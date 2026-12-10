import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { LOCKFILE_FILE, lockedVersion, parseLockfile, type Lockfile, type LockPack } from "../core/lockfile.js";
import { auditIntegrity, type AuditSkill } from "../core/audit.js";
import { readAdvisories, type Advisory } from "../registry/client.js";
import { cachedRegistryDir } from "../core/project.js";
import type { CliContext } from "./context.js";

export async function runAudit(ctx: CliContext): Promise<number> {
  const lockPath = join(ctx.projectDir, LOCKFILE_FILE);
  if (!existsSync(lockPath)) {
    process.stdout.write("nothing to audit — no lockfile\n");
    return 0;
  }
  const lock = parseLockfile(readFileSync(lockPath, "utf8"));

  let exitCode = 0;

  const advisoryFindings = await checkAdvisories(ctx, lock);
  for (const f of advisoryFindings) {
    process.stdout.write(`${f}\n`);
    exitCode = Math.max(exitCode, 1);
  }

  const skills: AuditSkill[] = [];
  for (const [pack, lp] of Object.entries(lock.packs)) {
    for (const skill of lp.skills) {
      skills.push({ pack, name: skill.name, hash: skill.hash, installedTo: skill.installedTo });
    }
  }
  const findings = await auditIntegrity(skills);
  for (const f of findings) {
    if (f.status === "ok") continue;
    process.stdout.write(`${f.status === "missing" ? "✗ missing" : "~ modified"} ${f.pack}/${f.name}${f.detail ? ` — ${f.detail}` : ""}\n`);
    exitCode = Math.max(exitCode, 1);
  }

  const okCount = findings.filter((f) => f.status === "ok").length;
  process.stdout.write(`${okCount} skill(s) verified, ${findings.length - okCount} finding(s)\n`);
  return exitCode;
}

async function checkAdvisories(ctx: CliContext, lock: Lockfile): Promise<string[]> {
  const registryDir = cachedRegistryDir(ctx);
  if (!registryDir) return [];

  let advisories: Advisory[];
  try {
    advisories = await readAdvisories(registryDir);
  } catch (err) {
    return [`! could not read registry advisories — ${(err as Error).message}`];
  }

  const out: string[] = [];
  for (const advisory of advisories) {
    const lp = lock.packs[advisory.pack];
    if (!lp) continue;
    if (advisory.version === undefined || matchesVersion(lp, advisory.version)) {
      out.push(`! advisory: ${advisory.pack} — ${advisory.reason}`);
    }
  }
  return out;
}

function matchesVersion(lp: LockPack, version: string): boolean {
  return version === lp.version || version === lp.ref || version === `v${lockedVersion(lp) ?? ""}`;
}
