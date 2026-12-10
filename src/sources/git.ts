import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, rm } from "node:fs/promises";
import { createHash } from "node:crypto";
import { join } from "node:path";
import { promisify } from "node:util";
import { SkpkgInfraError, SkpkgUserError } from "../core/errors.js";

const exec = promisify(execFile);

export function assertSafeRepoUrl(url: string): void {
  if (/^(https:\/\/|git@|ssh:\/\/)/.test(url)) return;
  if (url.startsWith("/") && existsSync(url)) return;
  throw new SkpkgUserError(`unsupported repo url "${url}" — use https/ssh git urls or existing local paths`);
}

function cacheKey(repoUrl: string): string {
  return createHash("sha256").update(repoUrl).digest("hex").slice(0, 16);
}

export interface FetchedPack {
  dir: string;
  commit?: string;
  ref?: string;
}

async function git(dir: string, ...args: string[]): Promise<string> {
  try {
    const { stdout } = await exec("git", args, {
      cwd: dir,
      env: { GIT_TERMINAL_PROMPT: "0", ...process.env }
    });
    return stdout.trim();
  } catch (err) {
    throw new SkpkgInfraError(`git ${args[0]} failed in ${dir}`, err);
  }
}

async function cloneTo(cacheDir: string, repoUrl: string): Promise<string> {
  const dest = join(cacheDir, cacheKey(repoUrl));
  if (!existsSync(join(dest, ".git"))) {
    await mkdir(cacheDir, { recursive: true });
    const cloneArgs = ["clone", "--filter=blob:none", repoUrl, dest];
    try {
      await exec("git", cloneArgs, { env: { GIT_TERMINAL_PROMPT: "0", ...process.env } });
    } catch {
      await rm(dest, { recursive: true, force: true });
      await mkdir(dest, { recursive: true });
      await git(cacheDir, "clone", repoUrl, dest).catch(() => undefined);
    }
    if (!existsSync(join(dest, ".git"))) {
      throw new SkpkgInfraError(`failed to clone ${repoUrl}`);
    }
  }
  return dest;
}

export function cachedPackDir(cacheDir: string, repoUrl: string): string | null {
  const dest = join(cacheDir, cacheKey(repoUrl));
  return existsSync(join(dest, ".git")) ? dest : null;
}

export async function fetchPack(
  source: { repoUrl: string; ref?: string },
  cacheDir: string
): Promise<FetchedPack> {
  assertSafeRepoUrl(source.repoUrl);
  const repo = await cloneTo(cacheDir, source.repoUrl);

  if (source.ref) {
    await git(repo, "fetch", "--tags", "--force", "origin").catch(() => undefined);
    try {
      await git(repo, "checkout", "--force", source.ref);
    } catch {
      throw new SkpkgUserError(`ref "${source.ref}" not found in ${source.repoUrl}`);
    }
  } else {
    await git(repo, "checkout", "--force", "HEAD").catch(() => undefined);
    try {
      await git(repo, "pull", "--ff-only");
    } catch {
      // detached or diverged local cache is fine; keep current state
    }
  }

  const commit = await git(repo, "rev-parse", "HEAD").catch(() => undefined);
  return { dir: repo, commit, ref: source.ref };
}

export async function listTags(repoUrl: string): Promise<string[]> {
  assertSafeRepoUrl(repoUrl);
  const out = await exec("git", ["ls-remote", "--tags", repoUrl], {
    env: { GIT_TERMINAL_PROMPT: "0", ...process.env }
  })
    .then((r) => r.stdout)
    .catch((err) => {
      throw new SkpkgInfraError(`could not list tags of ${repoUrl}`, err);
    });
  return [...new Set(
    out
      .split("\n")
      .map((line) => line.trim())
      .filter(Boolean)
      .map((line) => line.split("\t")[1] ?? "")
      .filter((ref) => ref.startsWith("refs/tags/") && !ref.endsWith("^{}"))
      .map((ref) => ref.slice("refs/tags/".length))
  )].sort();
}
