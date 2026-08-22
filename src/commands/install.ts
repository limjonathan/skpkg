import type { CliContext } from "./context.js";
import { installFromLockfile } from "../core/project.js";

export async function runInstall(ctx: CliContext): Promise<{ installedSkills: string[] }> {
  return installFromLockfile({
    projectDir: ctx.projectDir,
    cacheDir: ctx.cacheDir,
    registryDirOverride: ctx.registryDirOverride,
    home: ctx.home
  });
}
