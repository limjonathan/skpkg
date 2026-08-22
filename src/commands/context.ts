import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { findManifestRoot } from "../core/manifest.js";

export interface CliContext {
  projectDir: string;
  home: string;
  cacheDir: string;
  registryDirOverride?: string;
}

export async function resolveContext(cwd: string): Promise<CliContext> {
  const home = homedir();
  const projectDir = (await findManifestRoot(cwd)) ?? resolve(cwd);
  return {
    projectDir,
    home,
    cacheDir: process.env.SKPKG_CACHE_DIR ?? join(home, ".cache", "skpkg"),
    registryDirOverride: process.env.SKPKG_REGISTRY_DIR
  };
}
