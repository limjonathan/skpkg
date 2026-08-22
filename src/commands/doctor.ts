import { accessSync, constants, existsSync } from "node:fs";
import { join } from "node:path";
import { resolveAgentTargets } from "../core/agents.js";
import { readManifest } from "../core/manifest.js";
import { LOCKFILE_FILE } from "../core/lockfile.js";
import type { CliContext } from "./context.js";

export async function runDoctor(ctx: CliContext): Promise<void> {
  let manifestAgents: string[] = [];
  const hasManifest = existsSync(join(ctx.projectDir, "skpkg.json"));
  if (hasManifest) {
    manifestAgents = readManifest(ctx.projectDir).agents;
  }

  process.stdout.write(`project: ${ctx.projectDir}\n`);
  process.stdout.write(`manifest: ${hasManifest ? "found" : "missing — run skpkg init"}\n`);
  process.stdout.write(`lockfile: ${existsSync(join(ctx.projectDir, LOCKFILE_FILE)) ? "found" : "none"}\n\n`);

  process.stdout.write("agent targets:\n");
  for (const agent of new Set([...manifestAgents])) {
    try {
      const targets = resolveAgentTargets([agent as never], { home: ctx.home, projectDir: null });
      for (const t of targets) {
        checkWritable(t.dir);
      }
    } catch (err) {
      process.stderr.write(`  ! ${agent}: ${(err as Error).message}\n`);
    }
  }
}

function checkWritable(dir: string): void {
  if (!existsSync(dir)) {
    process.stdout.write(`  ~ ${dir} (will be created)\n`);
    return;
  }
  try {
    accessSync(dir, constants.W_OK);
    process.stdout.write(`  ok ${dir}\n`);
  } catch {
    process.stderr.write(`  ! ${dir} is not writable\n`);
  }
}
