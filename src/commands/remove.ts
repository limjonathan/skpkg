import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { LOCKFILE_FILE, parseLockfile, writeLockfile } from "../core/lockfile.js";
import { readManifest, writeManifest } from "../core/manifest.js";
import { executeRemoval, planRemoval } from "../core/remove.js";
import type { CliContext } from "./context.js";

export async function runRemove(ctx: CliContext, packName: string): Promise<string[]> {
  const lockPath = join(ctx.projectDir, LOCKFILE_FILE);
  if (!existsSync(lockPath)) {
    throw new Error(`no ${LOCKFILE_FILE} in ${ctx.projectDir}`);
  }
  const lockfile = parseLockfile(readFileSync(lockPath, "utf8"));
  const plan = planRemoval(lockfile, packName);

  executeRemoval(plan.removedSkills);
  writeLockfile(ctx.projectDir, plan.updatedLock);

  const manifest = readManifest(ctx.projectDir);
  if (manifest.dependencies[packName]) {
    const deps = { ...manifest.dependencies };
    delete deps[packName];
    writeManifest(ctx.projectDir, { ...manifest, dependencies: deps });
  }

  return plan.removedSkills.map((s) => s.name);
}
