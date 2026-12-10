import type { CliContext } from "./context.js";
import { updatePacks } from "../core/upgrade.js";

export async function runUpdate(
  ctx: CliContext,
  packs: string[],
  opts: { latest?: boolean } = {}
): Promise<{ changed: number; installed: number }> {
  const result = await updatePacks(ctx, packs, opts);

  if (result.changed.length === 0) {
    process.stdout.write("already up to date\n");
  } else {
    for (const change of result.changed) {
      process.stdout.write(`${change.pack}: ${change.from ?? "?"} -> ${change.to ?? "?"}\n`);
    }
  }

  return { changed: result.changed.length, installed: result.installedSkills.length };
}
