import { lt, maxSatisfying } from "semver";
import { SkpkgUserError } from "./errors.js";
import { readManifest, writeManifest, type NormalizedDependency } from "./manifest.js";
import { lockedVersion, writeLockfile, type Lockfile } from "./lockfile.js";
import {
  installResolved,
  loadRegistry,
  readLockIfExists,
  resolvePackTree,
  type ProjectCtx,
  type ResolveRequest
} from "./project.js";
import { getEntry } from "../registry/client.js";
import { availableVersions } from "./versions.js";

export type OutdatedStatus = "outdated" | "current" | "pinned" | "unknown";

export interface OutdatedEntry {
  pack: string;
  status: OutdatedStatus;
  current?: string;
  latest?: string;
  latestCompatible?: string;
  manifestRange?: string;
}

export async function findOutdated(ctx: ProjectCtx): Promise<OutdatedEntry[]> {
  const lock = readLockIfExists(ctx.projectDir);
  if (!lock) {
    throw new SkpkgUserError(`no skpkg.lock in ${ctx.projectDir} — nothing to compare`);
  }
  const manifest = readManifest(ctx.projectDir);
  const registry = await loadRegistry(ctx);
  const out: OutdatedEntry[] = [];

  for (const [packName, lp] of Object.entries(lock.packs).sort(([a], [b]) => a.localeCompare(b))) {
    const dep = manifest.dependencies[packName];
    const current = lockedVersion(lp);

    if (dep?.kind === "git" && dep.ref) {
      out.push({ pack: packName, status: "pinned", current: dep.ref });
      continue;
    }

    const entry = getEntry(registry.packs, packName);
    if (!entry) {
      out.push({ pack: packName, status: "unknown", current });
      continue;
    }

    const versions = await availableVersions(entry);
    const all = versions.map((v) => v.version);
    const latest = all[0];
    const latestCompatible =
      dep?.kind === "range" ? (maxSatisfying(all, dep.range) ?? undefined) : latest;

    const status: OutdatedStatus =
      current && latest && lt(current, latest) ? "outdated" : "current";

    out.push({
      pack: packName,
      status,
      current,
      latest,
      latestCompatible,
      ...(dep?.kind === "range" ? { manifestRange: dep.range } : {})
    });
  }

  return out;
}

export interface UpdateResult {
  changed: Array<{ pack: string; from?: string; to?: string }>;
  installedSkills: string[];
}

export async function updatePacks(
  ctx: ProjectCtx,
  names: string[],
  opts: { latest?: boolean } = {}
): Promise<UpdateResult> {
  const manifest = readManifest(ctx.projectDir);
  const lock: Lockfile | null = readLockIfExists(ctx.projectDir);
  const registry = await loadRegistry(ctx);

  const targets = names.length > 0 ? names : Object.keys(manifest.dependencies);
  if (targets.length === 0) {
    throw new SkpkgUserError("no dependencies declared in skpkg.json");
  }
  for (const name of targets) {
    if (!manifest.dependencies[name]) {
      throw new SkpkgUserError(`pack "${name}" is not a dependency in skpkg.json`);
    }
  }
  const targetSet = new Set(targets);

  const nextDeps: Record<string, NormalizedDependency> = { ...manifest.dependencies };
  const roots: ResolveRequest[] = [];

  for (const [name, dep] of Object.entries(manifest.dependencies)) {
    const isTarget = targetSet.has(name);

    if (dep.kind === "git") {
      if (isTarget && opts.latest) {
        const entry = getEntry(registry.packs, name);
        if (entry) {
          const versions = await availableVersions(entry);
          const newest = versions[0];
          if (newest) {
            const bumped: NormalizedDependency = {
              ...dep,
              repoUrl: entry.source,
              ref: newest.ref
            };
            nextDeps[name] = bumped;
            roots.push({ key: name, dep: bumped, requestedBy: "<cli>" });
            continue;
          }
        }
      }
      roots.push({ key: name, dep, requestedBy: isTarget ? "<cli>" : "<manifest>" });
      continue;
    }

    if (isTarget) {
      let range = dep.range;
      if (opts.latest) {
        const entry = getEntry(registry.packs, name);
        if (!entry) {
          throw new SkpkgUserError(`pack "${name}" not found in registry — cannot resolve latest`);
        }
        const versions = await availableVersions(entry);
        const newest = versions[0];
        if (!newest) {
          throw new SkpkgUserError(`pack "${name}" has no published versions`);
        }
        range = `^${newest.version}`;
        nextDeps[name] = { kind: "range", range };
      }
      roots.push({ key: name, dep: { kind: "range", range }, requestedBy: "<cli>" });
      continue;
    }

    const pinned = lock?.packs[name] ? lockedVersion(lock.packs[name]) : undefined;
    roots.push({
      key: name,
      dep: pinned ? { kind: "range", range: pinned } : dep,
      requestedBy: "<manifest>"
    });
  }

  const resolvedEntries = await resolvePackTree(ctx, roots);
  const mergedPacks = await installResolved(ctx, resolvedEntries, manifest, lock);

  const changed: UpdateResult["changed"] = [];
  for (const name of targets) {
    const from = lock?.packs[name] ? lockedVersion(lock.packs[name]) ?? lock.packs[name].ref : undefined;
    const to = mergedPacks[name]?.version ?? mergedPacks[name]?.ref;
    if (from !== to) changed.push({ pack: name, from, to });
  }

  writeManifest(ctx.projectDir, { ...manifest, dependencies: nextDeps });
  writeLockfile(ctx.projectDir, {
    version: 1,
    generatedAt: new Date().toISOString(),
    packs: mergedPacks
  });

  const installedSkills = [
    ...new Set(Object.values(mergedPacks).flatMap((p) => p.skills.map((s) => s.name)))
  ].sort();

  return { changed, installedSkills };
}
