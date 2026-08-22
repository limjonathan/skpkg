import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { LOCKFILE_FILE, parseLockfile } from "../core/lockfile.js";
import type { CliContext } from "./context.js";

export function runList(ctx: CliContext, asJson: boolean): void {
  const lockPath = join(ctx.projectDir, LOCKFILE_FILE);
  if (!existsSync(lockPath)) {
    process.stdout.write("no skills installed\n");
    return;
  }
  const lock = parseLockfile(readFileSync(lockPath, "utf8"));
  if (asJson) {
    process.stdout.write(`${JSON.stringify(lock.packs, null, 2)}\n`);
    return;
  }
  for (const [pack, lp] of Object.entries(lock.packs)) {
    const version = lp.ref ? `@${lp.ref}` : "";
    process.stdout.write(`${pack}${version}\n`);
    for (const skill of lp.skills) {
      process.stdout.write(`  ${skill.name}\n`);
    }
  }
}
