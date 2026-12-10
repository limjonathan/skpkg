import { existsSync, readFileSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { maxSatisfying, satisfies } from "semver";
import { ConflictError, SkpkgUserError } from "./errors.js";
import { detectSkillConflicts, type SkillRef } from "./conflicts.js";
import {
  MANIFEST_FILE,
  normalizeGitUrl,
  readManifest,
  writeManifest,
  type NormalizedDependency,
  type SkpkgManifest
} from "./manifest.js";
import { LOCKFILE_FILE, lockedVersion, parseLockfile, writeLockfile, type Lockfile, type LockPack } from "./lockfile.js";
import { installSkillDir, hashSkillDir, validateInstallable, validateSkillName } from "./installer.js";
import { discoverPack, type DiscoveredPack } from "./pack.js";
import { resolveAgentTargets } from "./agents.js";
import { cachedPackDir, fetchPack } from "../sources/git.js";
import { getEntry, loadRegistryFromDir, type IndexEntry } from "../registry/client.js";
import { availableVersions } from "./versions.js";

export { ConflictError as ConflictErrorClass };

export interface ProjectCtx {
  projectDir: string;
  home: string;
  cacheDir: string;
  registryDirOverride?: string;
}

interface ResolvedEntry {
  packName: string;
  repoUrl: string;
  ref?: string;
  commit?: string;
  source: "registry-range" | "git-ref";
  version?: string;
  path: string;
  pack: DiscoveredPack;
}


export function registryUrl(): string {
  return process.env.SKPKG_REGISTRY ?? "https://github.com/limjonathan/skpkg-registry.git";
}

export function registryCacheDir(ctx: ProjectCtx): string {
  return join(ctx.cacheDir, "registry");
}

export async function resolveRegistryDir(ctx: ProjectCtx): Promise<string> {
  if (ctx.registryDirOverride) return ctx.registryDirOverride;
  const { dir } = await fetchPack({ repoUrl: registryUrl() }, registryCacheDir(ctx));
  return dir;
}

/**
 * Offline view of the registry: the local override, or an existing cache clone.
 * Never touches the network, so `audit` still works with no connectivity.
 */
export function cachedRegistryDir(ctx: ProjectCtx): string | null {
  if (ctx.registryDirOverride) return ctx.registryDirOverride;
  return cachedPackDir(registryCacheDir(ctx), registryUrl());
}

export async function loadRegistry(ctx: ProjectCtx): Promise<{ packs: IndexEntry[] }> {
  return loadRegistryFromDir(await resolveRegistryDir(ctx));
}

function specToDependency(spec: string): { key: string; dep: NormalizedDependency } {
  if (/^(github:|https:\/\/|git@|ssh:\/\/|\/)/.test(spec)) {
    const hashIndex = spec.indexOf("#");
    const repoPart = hashIndex === -1 ? spec : spec.slice(0, hashIndex);
    const ref = hashIndex === -1 ? undefined : spec.slice(hashIndex + 1);
    return {
      key: deriveKey(repoPart),
      dep: { kind: "git", repoUrl: normalizeGitUrl(repoPart), ref, path: "." }
    };
  }
  const atIndex = spec.indexOf("@", 1);
  const name = atIndex === -1 ? spec : spec.slice(0, atIndex);
  const range = atIndex === -1 ? "*" : spec.slice(atIndex + 1);
  if (!/^[a-z0-9][a-z0-9-]*$/.test(name)) {
    throw new SkpkgUserError(`invalid pack name "${name}"`);
  }
  return { key: name, dep: { kind: "range", range } };
}

function deriveKey(repoPart: string): string {
  const cleaned = repoPart.replace(/\.git$/, "").split("/").pop() ?? "pack";
  const slug = cleaned.toLowerCase().replace(/[^a-z0-9-]+/g, "-").replace(/^-+|-+$/g, "");
  if (!slug) throw new SkpkgUserError(`cannot derive pack key from "${repoPart}"`);
  return slug;
}

type ResolveRequest = { key: string; dep: NormalizedDependency; requestedBy?: string };

export type { ResolveRequest };

export async function resolvePackTree(
  ctx: ProjectCtx,
  roots: ResolveRequest[]
): Promise<Map<string, ResolvedEntry>> {
  const registry = await loadRegistry(ctx);
  const resolved = new Map<string, ResolvedEntry>();
  const queue: ResolveRequest[] = [...roots];

  while (queue.length > 0) {
    const item = queue.shift()!;

    if (resolved.has(item.key)) {
      const existing = resolved.get(item.key)!;
      if (item.dep.kind === "range" && existing.version) {
        if (!satisfies(existing.version, item.dep.range)) {
          throw new ConflictError(
            `version conflict for pack "${item.key}": resolved ${existing.version} does not satisfy "${item.dep.range}" required by ${item.requestedBy ?? "<transitive>"}`
          );
        }
      }
      continue;
    }

    let repoUrl: string;
    let ref: string | undefined;
    let source: ResolvedEntry["source"];
    let version: string | undefined;
    let subPath = ".";

    if (item.dep.kind === "git") {
      repoUrl = item.dep.repoUrl;
      ref = item.dep.ref;
      subPath = item.dep.path;
      source = "git-ref";
    } else {
      const entry = getEntry(registry.packs, item.key);
      if (!entry) {
        throw new SkpkgUserError(
          `pack "${item.key}" not found in registry — install directly by git url, or run \`skpkg publish-info\` to add it`
        );
      }
      const versions = await availableVersions(entry);
      const best = maxSatisfying(
        versions.map((v) => v.version),
        item.dep.range
      );
      if (best === null) {
        throw new ConflictError(
          `no version of "${item.key}" satisfies "${item.dep.range}" (available: ${versions.map((v) => v.version).join(", ") || "none"})`
        );
      }
      const chosen = versions.find((v) => v.version === best)!;
      repoUrl = entry.source;
      ref = chosen.ref;
      version = chosen.version;
      source = "registry-range";
    }

    const fetched = await fetchPack({ repoUrl, ref }, join(ctx.cacheDir, "sources"));
    const checkoutDir = subPath !== "." ? join(fetched.dir, subPath) : fetched.dir;
    const pack = await discoverPack(checkoutDir, item.key);

    resolved.set(item.key, {
      packName: item.key,
      repoUrl,
      ref: ref ?? undefined,
      commit: fetched.commit,
      source,
      version,
      path: subPath,
      pack
    });

    for (const [depName, depRange] of Object.entries(pack.dependencies)) {
      queue.push({
        key: depName,
        dep: { kind: "range", range: depRange },
        requestedBy: `${item.key}@${version ?? ref ?? "HEAD"}`
      });
    }
  }

  return resolved;
}

function collectSkillRefs(resolvedEntries: ResolvedEntry[], existingLock: Lockfile | null): SkillRef[] {
  const refs: SkillRef[] = [];
  for (const entry of resolvedEntries) {
    for (const skill of entry.pack.skills) {
      refs.push({ skillName: skill.name, pack: entry.packName, path: skill.dir });
    }
  }
  if (existingLock) {
    for (const [packName, lp] of Object.entries(existingLock.packs)) {
      if (resolvedEntries.some((r) => r.packName === packName)) continue;
      for (const skill of lp.skills) {
        refs.push({ skillName: skill.name, pack: packName, path: "(installed)" });
      }
    }
  }
  return refs;
}

function applyOverridesToManifest(unresolved: ReturnType<typeof detectSkillConflicts>["unresolved"]): never {
  const lines = unresolved.map(
    (c) =>
      `  "${c.skillName}" provided by: ${c.holders.join(", ")}\n` +
      `    fix: skpkg.json overrides -> { "${c.skillName}": { "exclude": ["${c.holders[0]}"] } }`
  );
  throw new ConflictError(`skill conflicts detected:\n${lines.join("\n")}`);
}

export type { ResolvedEntry };

export async function installResolved(
  ctx: ProjectCtx,
  resolvedEntries: Map<string, ResolvedEntry>,
  manifest: SkpkgManifest,
  existingLock: Lockfile | null
): Promise<Record<string, LockPack>> {
  const targets = resolveAgentTargets(manifest.agents, { home: ctx.home, projectDir: null });
  const exclusionPairs = new Set<string>();

  const conflictInput = collectSkillRefs([...resolvedEntries.values()], existingLock);
  const report = detectSkillConflicts(conflictInput, manifest.overrides);
  if (report.unresolved.length > 0) {
    applyOverridesToManifest(report.unresolved);
  }
  for (const ex of report.appliedExcludes) {
    exclusionPairs.add(`${ex.skillName}\u0000${ex.excludedPack}`);
  }

  const survivingByPack = new Map<string, Set<string>>();
  for (const ref of report.survivingSkills) {
    if (ref.path === "(installed)") continue;
    let set = survivingByPack.get(ref.pack);
    if (!set) {
      set = new Set();
      survivingByPack.set(ref.pack, set);
    }
    set.add(ref.skillName);
  }

  const merged: Record<string, LockPack> = structuredClone(existingLock?.packs ?? {});
  const warnings: string[] = [];
  const managedSkillNames = new Set<string>();
  if (existingLock) {
    for (const lp of Object.values(existingLock.packs)) {
      for (const s of lp.skills) {
        managedSkillNames.add(s.name);
      }
    }
  }

  for (const [packName, entry] of resolvedEntries) {
    const surviving = survivingByPack.get(packName) ?? new Set<string>();
    const skillsToInstall = entry.pack.skills.filter((s) => surviving.has(s.name));
    validateInstallable(
      skillsToInstall.map((s) => s.name),
      targets.map((t) => t.dir),
      { managedSkillNames }
    );
  }

  for (const [packName, entry] of resolvedEntries) {
    const surviving = survivingByPack.get(packName) ?? new Set<string>();
    const skillNames = entry.pack.skills.filter((s) => surviving.has(s.name)).map((s) => s.name);

    const exclusions = report.appliedExcludes
      .filter((ex) => surviving.has(ex.skillName))
      .map((ex) => ({ skillName: ex.skillName, excludedPack: ex.excludedPack }));

    const prev = existingLock?.packs[packName];
    const reusable =
      prev !== undefined &&
      (prev.commit ?? prev.ref ?? "") === (entry.commit ?? entry.ref ?? "") &&
      prev.skills.map((s) => s.name).sort().join("\u0000") === [...skillNames].sort().join("\u0000") &&
      prev.skills.every((s) => s.installedTo.every((dir) => existsSync(dir)));

    if (reusable) {
      merged[packName] = { ...prev, exclusions };
      continue;
    }

    const lockSkills = [];
    for (const skill of entry.pack.skills.filter((s) => surviving.has(s.name))) {
      validateSkillName(skill.name);
      const installedTo: string[] = [];
      for (const target of targets) {
        const { installedDir, warnings: w } = await installSkillDir(
          skill.dir,
          target.dir,
          skill.name
        );
        installedTo.push(installedDir);
        warnings.push(...w);
      }
      lockSkills.push({ name: skill.name, hash: await hashSkillDir(skill.dir), installedTo });
    }

    if (lockSkills.length > 0) {
      merged[packName] = {
        resolved: entry.repoUrl,
        ...(entry.ref ? { ref: entry.ref } : {}),
        ...(entry.commit ? { commit: entry.commit } : {}),
        ...(entry.version ? { version: entry.version } : {}),
        ...(entry.path !== "." ? { path: entry.path } : {}),
        source: entry.source,
        skills: lockSkills,
        exclusions
      };
    } else {
      delete merged[packName];
    }
  }

  for (const ex of report.appliedExcludes) {
    const loser = merged[ex.excludedPack];
    if (!loser || resolvedEntries.has(ex.excludedPack)) continue;
    loser.skills = loser.skills.filter((s) => s.name !== ex.skillName);
    if (loser.skills.length === 0) {
      delete merged[ex.excludedPack];
    }
  }

  for (const warning of [...new Set(warnings)]) {
    process.stderr.write(`warning: ${warning}\n`);
  }
  return merged;
}

export interface AddResult {
  installedSkills: string[];
  warnings: string[];
}

export async function addPack(args: ProjectCtx & { spec: string }): Promise<AddResult> {
  const manifest = readManifest(args.projectDir);
  const existingLock = readLockIfExists(args.projectDir);

  const { key, dep } = specToDependency(args.spec);

  const roots: ResolveRequest[] = Object.entries(manifest.dependencies)
    .filter(([name]) => name !== key)
    .map(([name, existing]) => {
      const prev = existingLock?.packs[name];
      const pinned = prev ? lockedVersion(prev) : undefined;
      const dep: NormalizedDependency =
        pinned && existing.kind === "range" ? { kind: "range", range: pinned } : existing;
      return { key: name, dep, requestedBy: "<manifest>" };
    });
  roots.push({ key, dep, requestedBy: "<cli>" });

  const resolvedEntries = await resolvePackTree(args, roots);
  const mergedPacks = await installResolved(args, resolvedEntries, manifest, existingLock);

  const updatedDeps: Record<string, NormalizedDependency> = { ...manifest.dependencies };
  updatedDeps[key] =
    dep.kind === "git"
      ? dep
      : (() => {
          const version = resolvedEntries.get(key)?.version;
          return version ? { kind: "range", range: `^${version}` } : dep;
        })();
  writeManifest(args.projectDir, { ...manifest, dependencies: updatedDeps });

  const lockfile: Lockfile = {
    version: 1,
    generatedAt: new Date().toISOString(),
    packs: mergedPacks
  };
  writeLockfile(args.projectDir, lockfile);

  const installedSkills = [
    ...new Set(Object.values(mergedPacks).flatMap((p) => p.skills.map((s) => s.name)))
  ];
  return { installedSkills: installedSkills.sort(), warnings: [] };
}

export async function installFromLockfile(args: ProjectCtx): Promise<AddResult> {
  const lockPath = join(args.projectDir, LOCKFILE_FILE);
  if (!existsSync(lockPath)) {
    throw new SkpkgUserError(`no ${LOCKFILE_FILE} in ${args.projectDir} — run \`skpkg add <pack>\` first`);
  }
  const lockfile = parseLockfile(await readFile(lockPath, "utf8"));
  const manifest = readManifest(args.projectDir);
  const resolvedEntries = new Map<string, ResolvedEntry>();

  for (const [packName, lp] of Object.entries(lockfile.packs)) {
    const fetched = await fetchPack({ repoUrl: lp.resolved, ref: lp.commit ?? lp.ref }, join(args.cacheDir, "sources"));
    const checkoutDir = lp.path && lp.path !== "." ? join(fetched.dir, lp.path) : fetched.dir;
    const pack = await discoverPack(checkoutDir, packName);
    resolvedEntries.set(packName, {
      packName,
      repoUrl: lp.resolved,
      ref: lp.ref,
      commit: lp.commit ?? fetched.commit,
      source: lp.source,
      version: lp.version,
      path: lp.path ?? ".",
      pack
    });
  }

  const mergedPacks = await installResolved(args, resolvedEntries, manifest, lockfile);
  writeLockfile(args.projectDir, { ...lockfile, generatedAt: new Date().toISOString(), packs: mergedPacks });

  const installedSkills = [
    ...new Set(Object.values(mergedPacks).flatMap((p) => p.skills.map((s) => s.name)))
  ];
  return { installedSkills: installedSkills.sort(), warnings: [] };
}

export function readLockIfExists(projectDir: string): Lockfile | null {
  const p = join(projectDir, LOCKFILE_FILE);
  if (!existsSync(p)) return null;
  try {
    return parseLockfile(readFileSync(p, "utf8"));
  } catch {
    return null;
  }
}

export async function initProject(projectDir: string, agents: string[]): Promise<void> {
  if (existsSync(join(projectDir, MANIFEST_FILE))) {
    throw new SkpkgUserError(`${MANIFEST_FILE} already exists in ${projectDir}`);
  }
  writeManifest(projectDir, {
    version: 1,
    agents: agents as SkpkgManifest["agents"],
    dependencies: {},
    overrides: {}
  });
}
