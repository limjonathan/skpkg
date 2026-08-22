import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { cp, mkdir, mkdtemp, readdir, readFile, rename, rm, stat } from "node:fs/promises";
import { basename, join } from "node:path";
import { SkpkgUserError } from "./errors.js";

const SKILL_NAME_RE = /^[a-z0-9][a-z0-9._-]*$/;

export async function hashSkillDir(dir: string): Promise<string> {
  const files = await listFilesRecursive(dir);
  const hash = createHash("sha256");
  for (const file of files.sort()) {
    hash.update(file.relPath);
    hash.update("\0");
    hash.update(await readFile(file.absPath));
    hash.update("\0");
  }
  return `sha256-${hash.digest("hex")}`;
}

async function listFilesRecursive(
  dir: string,
  prefix: string = ""
): Promise<Array<{ absPath: string; relPath: string }>> {
  const out: Array<{ absPath: string; relPath: string }> = [];
  const entries = await readdir(dir, { withFileTypes: true });
  for (const entry of entries) {
    const absPath = join(dir, entry.name);
    const relPath = prefix ? `${prefix}/${entry.name}` : entry.name;
    if (entry.isDirectory()) {
      out.push(...(await listFilesRecursive(absPath, relPath)));
    } else if (entry.isFile()) {
      out.push({ absPath, relPath });
    }
  }
  return out;
}

export interface InstallResult {
  installedDir: string;
  warnings: string[];
}

export function validateSkillName(name: string): void {
  if (!SKILL_NAME_RE.test(name) || name.includes("..")) {
    throw new SkpkgUserError(`invalid skill name "${name}" (path traversal or bad characters)`);
  }
}

export interface InstallOptions {
  managedSkillNames?: Set<string>;
}

export function validateInstallable(
  skillNames: string[],
  targetRoots: string[],
  options: InstallOptions = {}
): void {
  const managed = options.managedSkillNames ?? new Set<string>();
  for (const name of skillNames) {
    validateSkillName(name);
    for (const root of targetRoots) {
      const finalDir = join(root, name);
      if (!existsSync(finalDir)) continue;
      if (managed.has(name)) continue;
      throw new SkpkgUserError(
        `refusing to overwrite unmanaged directory "${finalDir}" — it was not installed by skpkg. Remove it manually or move it aside, then re-run.`
      );
    }
  }
}

export async function installSkillDir(
  srcDir: string,
  targetRoot: string,
  skillName: string,
  _options: InstallOptions = {}
): Promise<InstallResult> {
  validateSkillName(skillName);

  await mkdir(targetRoot, { recursive: true });
  const staging = await mkdtemp(join(targetRoot, ".skpkg-stage-"));
  const stagedDir = join(staging, "skill");
  try {
    await mkdir(stagedDir, { recursive: true });
    await cp(srcDir, stagedDir, { recursive: true });

    const finalDir = join(targetRoot, skillName);
    if (existsSync(finalDir)) {
      const existingStat = await stat(finalDir);
      if (!existingStat.isDirectory()) {
        throw new SkpkgUserError(`${finalDir} exists and is not a directory`);
      }
      await rm(finalDir, { recursive: true });
    }
    await rename(stagedDir, finalDir);

    const warnings = await collectWarnings(finalDir);
    return { installedDir: finalDir, warnings };
  } finally {
    await rm(staging, { recursive: true, force: true });
  }
}

export async function collectWarnings(skillDir: string): Promise<string[]> {
  const warnings: string[] = [];
  const scriptsDir = join(skillDir, "scripts");
  if (existsSync(scriptsDir)) {
    warnings.push(`pack ships executable scripts in ${basename(skillDir)}/scripts/ — review before trusting`);
  }
  for (const file of await listFilesRecursive(skillDir)) {
    const name = basename(file.relPath);
    if (/^\.env|^id_rsa|^id_ed25519$|\.pem$|\.key$/.test(name)) {
      warnings.push(`sensitive-looking file in pack: ${file.relPath}`);
    }
  }
  return warnings;
}
