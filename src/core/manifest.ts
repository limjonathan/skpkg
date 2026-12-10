import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, isAbsolute, join, resolve } from "node:path";
import { validRange } from "semver";
import { z } from "zod";
import { SkpkgUserError } from "./errors.js";
export const AGENT_NAMES = ["claude-code", "opencode", "codex", "cursor", "shared"] as const;
export type AgentName = (typeof AGENT_NAMES)[number];

const gitUrl = z
  .string()
  .refine(
    (u) =>
      u.startsWith("https://") ||
      u.startsWith("git@") ||
      u.startsWith("ssh://") ||
      (u.startsWith("/") && existsSync(u)),
    { message: "must be an https/ssh git URL or an existing local repo path" }
  );

const dependencyObject = z.object({
  git: gitUrl,
  ref: z.string().min(1).optional(),
  path: z.string().refine((p) => !isAbsolute(p) && !p.includes(".."), "path must be relative and safe").optional(),
  version: z.string().optional()
});

const dependencySchema = z.union([z.string(), dependencyObject]);

const manifestSchema = z.object({
  version: z.literal(1),
  name: z.string().min(1).max(214).optional(),
  agents: z.array(z.string()).default(["shared"]),
  dependencies: z.record(z.string(), dependencySchema).default({}),
  overrides: z
    .record(
      z.string(),
      z.object({
        exclude: z.array(z.string()).min(1)
      })
    )
    .default({})
});

export type RawDependency = z.infer<typeof dependencyObject>;
export type NormalizedDependency =
  | { kind: "range"; range: string }
  | { kind: "git"; repoUrl: string; ref?: string; path: string; range?: string };
export type Overrides = Record<string, { exclude: string[] }>;
export type SkpkgManifest = {
  version: 1;
  name?: string;
  agents: AgentName[];
  dependencies: Record<string, NormalizedDependency>;
  overrides: Overrides;
};

export function normalizeGitUrl(raw: string): string {
  let url = raw.trim();
  if (url.startsWith("github:")) {
    const rest = url.slice("github:".length);
    return `https://github.com/${rest.replace(/\.git$/, "")}.git`;
  }
  url = url.replace(/\/+$/, "");
  if (!url.endsWith(".git") && /^https:\/\/(github\.com|gitlab\.com|bitbucket\.org)\//.test(url)) {
    return `${url}.git`;
  }
  return url;
}

function normalizeDependency(key: string, dep: string | RawDependency): NormalizedDependency {
  if (typeof dep === "string") {
    if (/^(github:|https:\/\/|git@|ssh:\/\/)/.test(dep)) {
      const hashIndex = dep.indexOf("#");
      const repoPart = hashIndex === -1 ? dep : dep.slice(0, hashIndex);
      const ref = hashIndex === -1 ? undefined : dep.slice(hashIndex + 1);
      if (ref !== undefined && !/^[A-Za-z0-9._/-]+$/.test(ref)) {
        throw new SkpkgUserError(`dependency "${key}": invalid ref "${ref}"`);
      }
      return { kind: "git", repoUrl: normalizeGitUrl(repoPart), ref, path: "." };
    }
    if (validRange(dep) === null) {
      throw new SkpkgUserError(`dependency "${key}": "${dep}" is not a valid semver range`);
    }
    return { kind: "range", range: dep };
  }

  const range = dep.version;
  if (range !== undefined && validRange(range) === null) {
    throw new SkpkgUserError(`dependency "${key}": "${range}" is not a valid semver range`);
  }
  return {
    kind: "git",
    repoUrl: normalizeGitUrl(dep.git),
    ref: dep.ref,
    path: dep.path ?? ".",
    range
  };
}

export function parseManifest(input: unknown): SkpkgManifest {
  const parsed = manifestSchema.parse(input);
  const unknownAgents = parsed.agents.filter((a) => !AGENT_NAMES.includes(a as AgentName));
  if (unknownAgents.length > 0) {
    throw new SkpkgUserError(
      `unknown agent(s): ${unknownAgents.join(", ")} — valid: ${AGENT_NAMES.join(", ")}`
    );
  }
  const dependencies: Record<string, NormalizedDependency> = {};
  for (const [key, dep] of Object.entries(parsed.dependencies)) {
    dependencies[key] = normalizeDependency(key, dep as string | RawDependency);
  }
  return {
    version: 1,
    name: parsed.name,
    agents: parsed.agents as AgentName[],
    dependencies,
    overrides: parsed.overrides
  };
}

export const MANIFEST_FILE = "skpkg.json";

export function readManifest(projectDir: string): SkpkgManifest {
  const file = join(projectDir, MANIFEST_FILE);
  let raw: string;
  try {
    raw = readFileSync(file, "utf8");
  } catch {
    throw new SkpkgUserError(`no ${MANIFEST_FILE} found in ${projectDir} — run \`skpkg init\` first`);
  }
  try {
    return parseManifest(JSON.parse(raw));
  } catch (err) {
    if (err instanceof SkpkgUserError) throw err;
    throw new SkpkgUserError(`invalid ${MANIFEST_FILE}: ${(err as Error).message}`);
  }
}

export function writeManifest(projectDir: string, manifest: SkpkgManifest): void {
  writeFileSync(join(projectDir, MANIFEST_FILE), serializeManifest(manifest));
}

export function serializeManifest(manifest: SkpkgManifest): string {
  const out = {
    version: 1,
    ...(manifest.name ? { name: manifest.name } : {}),
    agents: manifest.agents,
    dependencies: Object.fromEntries(
      Object.entries(manifest.dependencies).map(([key, dep]) => [
        key,
        dep.kind === "range" ? dep.range : { git: dep.repoUrl, ...(dep.ref ? { ref: dep.ref } : {}), ...(dep.path !== "." ? { path: dep.path } : {}), ...(dep.range ? { version: dep.range } : {}) }
      ])
    ),
    overrides: manifest.overrides
  };
  return `${JSON.stringify(out, null, 2)}\n`;
}

export async function findManifestRoot(startDir: string): Promise<string | null> {
  let dir = resolve(startDir);
  for (;;) {
    if (existsSync(join(dir, MANIFEST_FILE))) return dir;
    const parent = dirname(dir);
    if (parent === dir) return null;
    dir = parent;
  }
}
