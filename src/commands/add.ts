import type { CliContext } from "./context.js";
import { addPack } from "../core/project.js";

export async function runAdd(ctx: CliContext, spec: string): Promise<{ installedSkills: string[] }> {
  return addPack({
    projectDir: ctx.projectDir,
    spec,
    cacheDir: ctx.cacheDir,
    registryDirOverride: ctx.registryDirOverride,
    home: ctx.home
  });
}
