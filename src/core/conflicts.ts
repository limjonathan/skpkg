import type { Overrides } from "./manifest.js";

export interface SkillRef {
  skillName: string;
  pack: string;
  path: string;
}

export interface Conflict {
  skillName: string;
  holders: string[];
}

export interface AppliedExclude {
  skillName: string;
  excludedPack: string;
}

export interface ConflictReport {
  conflicts: Conflict[];
  unresolved: Conflict[];
  appliedExcludes: AppliedExclude[];
  survivingSkills: SkillRef[];
}

export function detectSkillConflicts(skillRefs: SkillRef[], overrides: Overrides): ConflictReport {
  const byName = new Map<string, Map<string, SkillRef>>();
  for (const ref of skillRefs) {
    let holders = byName.get(ref.skillName);
    if (!holders) {
      holders = new Map();
      byName.set(ref.skillName, holders);
    }
    holders.set(`${ref.pack}:${ref.path}`, ref);
  }

  const conflicts: Conflict[] = [];
  const unresolved: Conflict[] = [];
  const appliedExcludes: AppliedExclude[] = [];
  const survivingSkills: SkillRef[] = [];

  for (const [skillName, holders] of [...byName.entries()].sort(([a], [b]) => a.localeCompare(b))) {
    if (holders.size === 1) {
      survivingSkills.push([...holders.values()][0]);
      continue;
    }

    const allHolders = [...holders.values()];
    const distinctPacks = [...new Set(allHolders.map((h) => h.pack))];
    conflicts.push({ skillName, holders: distinctPacks });

    const selfConflicting = distinctPacks.some(
      (pack) => allHolders.filter((h) => h.pack === pack).length > 1
    );
    if (selfConflicting) {
      unresolved.push({ skillName, holders: distinctPacks });
      continue;
    }

    const excludeList = new Set(overrides[skillName]?.exclude ?? []);
    const survivors = allHolders.filter((h) => !excludeList.has(h.pack));
    for (const pack of distinctPacks) {
      if (excludeList.has(pack)) {
        appliedExcludes.push({ skillName, excludedPack: pack });
      }
    }

    const remainingPacks = new Set(survivors.map((h) => h.pack));
    if (remainingPacks.size === 0) {
      unresolved.push({
        skillName,
        holders: distinctPacks
      });
      continue;
    }

    for (const survivor of survivors) {
      survivingSkills.push(survivor);
    }
    if (remainingPacks.size > 1) {
      unresolved.push({ skillName, holders: [...remainingPacks].sort() });
    }
  }

  return { conflicts, unresolved, appliedExcludes, survivingSkills };
}
