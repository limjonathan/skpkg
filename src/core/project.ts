import { existsSync, readFileSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { maxSatisfying, rcompare, valid } from "semver";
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
import { LOCKFILE_FILE, parseLockfile, writeLockfile, type Lockfile, type LockPack } from "./lockfile.js";
import { installSkillDir, hashSkillDir, validateInstallable, validateSkillName } from "./installer.js";
import { discoverPack, type DiscoveredPack } from "./pack.js";
import { resolveAgentTargets } from "./agents.js";
import { fetchPack, listTags } from "../sources/git.js";
import { getEntry, loadRegistryFromDir, type IndexEntry } from "../registry/client.js";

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
  pack: DiscoveredPack;
}

async function loadRegistry(ctx: ProjectCtx): Promise<{ packs: IndexEntry[] }> {
  if (ctx.registryDirOverride) {
    return loadRegistryFromDir(ctx.registryDirOverride);
  }
  const configUrl =
    process.env.SKPKG_REGISTRY ?? "https://github.com/skpkg/skpkg-registry.git";
  const { dir } = await fetchPack({ repoUrl: configUrl }, join(ctx.cacheDir, "registry"));
  return loadRegistryFromDir(dir);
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

async function resolvePackTree(
  ctx: ProjectCtx,
  roots: Array<{ key: string; dep: NormalizedDependency }>
): Promise<Map<string, ResolvedEntry>> {
  const registry = await loadRegistry(ctx);
  const resolved = new Map<string, ResolvedEntry>();
  const queue = [...roots];

  while (queue.length > 0) {
    const item = queue.shift()!;
    if (resolved.has(item.key)) continue;

    let repoUrl: string;
    let ref: string | undefined;
    let source: ResolvedEntry["source"];
    let version: string | undefined;

    if (item.dep.kind === "git") {
      repoUrl = item.dep.repoUrl;
      ref = item.dep.ref;
      source = "git-ref";
    } else {
      const entry = getEntry(registry.packs, item.key);
      if (!entry) {
        throw new SkpkgUserError(
          `pack "${item.key}" not found in registry — install directly by git url, or run \`skpkg publish-info\` to add it`
        );
      }
      let versions = entry.versions;
      if (versions.length === 0) {
        const tags = await listTags(entry.source);
        versions = tags
          .map((tag) => ({ version: tag.replace(/^v/, ""), ref: tag }))
          .filter((v) => valid(v.version));
        versions.sort((a, b) => rcompare(a.version, b.version));
      }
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
    const checkoutDir = item.dep.kind === "git" && item.dep.path !== "." ? join(fetched.dir, item.dep.path) : fetched.dir;
    const pack = await discoverPack(checkoutDir, item.key);

    resolved.set(item.key, {
      packName: item.key,
      repoUrl,
      ref: ref ?? undefined,
      commit: fetched.commit,
      source,
      version,
      pack
    });

    for (const [depName, depRange] of Object.entries(pack.dependencies)) {
      if (!resolved.has(depName)) {
        queue.push({ key: depName, dep: { kind: "range", range: depRange } });
      }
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

async function installResolved(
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

    const exclusions = report.appliedExcludes
      .filter((ex) => surviving.has(ex.skillName))
      .map((ex) => ({ skillName: ex.skillName, excludedPack: ex.excludedPack }));

    if (lockSkills.length > 0) {
      merged[packName] = {
        resolved: entry.repoUrl,
        ...(entry.ref ? { ref: entry.ref } : {}),
        ...(entry.commit ? { commit: entry.commit } : {}),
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
  const resolvedEntries = await resolvePackTree(args, [{ key, dep }]);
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
    const pack = await discoverPack(fetched.dir, packName);
    resolvedEntries.set(packName, {
      packName,
      repoUrl: lp.resolved,
      ref: lp.ref,
      commit: lp.commit ?? fetched.commit,
      source: lp.source,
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

function readLockIfExists(projectDir: string): Lockfile | null {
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
