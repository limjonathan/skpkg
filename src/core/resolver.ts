import { maxSatisfying, validRange } from "semver";
import { ConflictError, SkpkgInfraError, SkpkgUserError } from "./errors.js";

export interface PackCandidate {
  name: string;
  versions: Array<{ version: string; ref?: string; commit?: string }>;
  dependencies: Record<string, string>;
}

export interface ResolveInput {
  packs?: Record<string, string>;
  gitRefs?: Record<string, { repoUrl: string; ref?: string; path?: string }>;
}

export interface ResolvedPack {
  resolved: string;
  ref?: string;
  commit?: string;
  version?: string;
  source: "registry-range" | "git-ref";
}

export interface Resolution {
  packs: Record<string, ResolvedPack>;
}

interface Request {
  pack: string;
  range: string | null;
  requester: string;
}

const MAX_DEPTH = 64;

export function resolveDependencies(input: ResolveInput, ctx: { candidates: PackCandidate[] }): Resolution {
  const byName = new Map(ctx.candidates.map((c) => [c.name, c]));
  const worklist: Request[] = [];
  const resolved = new Map<string, ResolvedPack>();
  const constraints = new Map<string, Array<{ range: string; requester: string }>>();

  for (const [pack, dep] of Object.entries(input.gitRefs ?? {})) {
    resolved.set(pack, {
      resolved: dep.repoUrl,
      ref: dep.ref,
      source: "git-ref"
    });
  }

  for (const [pack, range] of Object.entries(input.packs ?? {})) {
    if (resolved.has(pack)) continue;
    if (validRange(range) === null) {
      throw new SkpkgUserError(`dependency "${pack}": "${range}" is not a valid semver range`);
    }
    worklist.push({ pack, range, requester: "<root>" });
  }

  let depth = 0;
  while (worklist.length > 0) {
    depth += 1;
    if (depth > MAX_DEPTH) {
      throw new SkpkgUserError("dependency graph too deep — possible circular dependency");
    }
    const req = worklist.shift() as Request;

    const existing = resolved.get(req.pack);
    if (existing && existing.source === "registry-range") {
      const list = constraints.get(req.pack) ?? [];
      list.push({ range: req.range ?? "*", requester: req.requester });
      constraints.set(req.pack, list);
      continue;
    }
    if (existing) continue;

    const candidate = byName.get(req.pack);
    if (!candidate) {
      throw new SkpkgUserError(`unknown pack "${req.pack}" (required by ${req.requester})`);
    }

    const list = constraints.get(req.pack) ?? [];
    list.push({ range: req.range ?? "*", requester: req.requester });
    constraints.set(req.pack, list);

    const bestVersion = pickBest(candidate.versions.map((v) => v.version), req.range ?? "*", req.pack);
    const chosen = candidate.versions.find((v) => v.version === bestVersion);
    if (!chosen) {
      throw new SkpkgInfraError(`internal: lost version entry for "${req.pack}"`);
    }
    resolved.set(req.pack, {
      resolved: `registry:${req.pack}`,
      version: chosen.version,
      ref: chosen.ref,
      commit: chosen.commit,
      source: "registry-range"
    });
    for (const [depPack, depRange] of Object.entries(candidate.dependencies)) {
      worklist.push({ pack: depPack, range: depRange, requester: `${req.pack}@${chosen.version}` });
    }
  }

  for (const [pack, list] of constraints) {
    const chosen = resolved.get(pack);
    if (!chosen || chosen.source !== "registry-range" || !chosen.version) continue;
    for (const { range } of list) {
      if (!satisfies(chosen.version, range)) {
        throw new ConflictError(
          `version conflict for pack "${pack}": locked ${chosen.version} does not satisfy all ranges (${list
            .map((c) => `"${c.range}" from ${c.requester}`)
            .join(", ")})`
        );
      }
    }
  }

  return { packs: Object.fromEntries(resolved) };
}

import { satisfies as semverSatisfies } from "semver";

function satisfies(version: string, range: string): boolean {
  return semverSatisfies(version, range);
}

function pickBest(versions: string[], range: string, pack: string): string {
  const best = maxSatisfying(versions, range);
  if (best === null) {
    throw new ConflictError(
      `no version of "${pack}" satisfies "${range}" (available: ${versions.join(", ")})`
    );
  }
  return best;
}
