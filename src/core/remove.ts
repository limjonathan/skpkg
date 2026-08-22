import { existsSync, rmSync } from "node:fs";
import { SkpkgUserError } from "./errors.js";
import type { Lockfile, LockSkill } from "./lockfile.js";

export interface RemovalPlan {
  removedSkills: LockSkill[];
  remainingPacks: string[];
  updatedLock: Lockfile;
}

export function planRemoval(lockfile: Lockfile, packName: string): RemovalPlan {
  const packs = structuredClone(lockfile.packs);
  const target = packs[packName];
  if (!target) {
    throw new SkpkgUserError(
      `pack "${packName}" not found in lockfile — installed packs: ${Object.keys(packs).join(", ") || "(none)"}`
    );
  }
  delete packs[packName];

  for (const lp of Object.values(packs)) {
    lp.exclusions = lp.exclusions.filter((ex) => ex.excludedPack !== packName);
  }

  const provided = new Set<string>();
  for (const lp of Object.values(packs)) {
    for (const skill of lp.skills) {
      provided.add(skill.name);
    }
  }

  const removedSkills = target.skills.filter((s) => !provided.has(s.name));

  return {
    removedSkills,
    remainingPacks: Object.keys(packs).sort(),
    updatedLock: {
      version: 1,
      generatedAt: lockfile.generatedAt,
      packs
    }
  };
}

export function executeRemoval(removedSkills: LockSkill[]): void {
  for (const skill of removedSkills) {
    for (const dir of skill.installedTo) {
      if (existsSync(dir)) {
        rmSync(dir, { recursive: true, force: true });
      }
    }
  }
}
