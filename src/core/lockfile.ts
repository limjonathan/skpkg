import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";
import { SkpkgUserError } from "./errors.js";

import { valid } from "semver";

const sha256Hash = z.string().regex(/^sha256-[a-f0-9]{64}$/, "must be sha256-<64 hex chars>");

export const LOCKFILE_FILE = "skpkg.lock";

const lockSkillSchema = z.object({
  name: z.string().regex(/^[a-z0-9][a-z0-9-]*$/, "skill names are lowercase-hyphen"),
  hash: sha256Hash,
  installedTo: z.array(z.string()).default([])
});

const lockPackSchema = z.object({
  resolved: z.string().min(1),
  ref: z.string().optional(),
  commit: z.string().optional(),
  version: z.string().optional(),
  path: z.string().optional(),
  source: z.enum(["registry-range", "git-ref"]),
  skills: z.array(lockSkillSchema).nonempty(),
  exclusions: z
    .array(
      z.object({
        skillName: z.string(),
        excludedPack: z.string()
      })
    )
    .default([])
});

const lockfileSchema = z.object({
  version: z.literal(1),
  generatedAt: z.string().datetime(),
  packs: z.record(z.string(), lockPackSchema)
});

export type LockSkill = z.infer<typeof lockSkillSchema>;
export type LockExclusion = z.infer<typeof lockfileSchema>["packs"][string]["exclusions"][number];
export type LockPack = {
  resolved: string;
  ref?: string;
  commit?: string;
  version?: string;
  path?: string;
  source: "registry-range" | "git-ref";
  skills: LockSkill[];
  exclusions: LockExclusion[];
};
export type Lockfile = {
  version: 1;
  generatedAt: string;
  packs: Record<string, LockPack>;
};

export function parseLockfile(text: string): Lockfile {
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch (err) {
    throw new SkpkgUserError(`invalid ${LOCKFILE_FILE}: not JSON (${(err as Error).message})`);
  }
  const result = lockfileSchema.safeParse(json);
  if (!result.success) {
    const issue = result.error.issues[0];
    throw new SkpkgUserError(`invalid ${LOCKFILE_FILE} at "${issue.path.join(".")}": ${issue.message}`);
  }
  return result.data;
}

export function readLockfile(projectDir: string): Lockfile | null {
  const file = join(projectDir, LOCKFILE_FILE);
  if (!existsSync(file)) return null;
  return parseLockfile(readFileSync(file, "utf8"));
}

function sortPacks(packs: Record<string, LockPack>): Record<string, LockPack> {
  const out: Record<string, LockPack> = {};
  for (const key of Object.keys(packs).sort()) {
    const pack = packs[key];
    out[key] = {
      ...pack,
      skills: [...pack.skills].sort((a, b) => a.name.localeCompare(b.name)),
      exclusions: [...pack.exclusions].sort((a, b) =>
        a.skillName.localeCompare(b.skillName) || a.excludedPack.localeCompare(b.excludedPack)
      )
    };
  }
  return out;
}

export function serializeLockfile(lockfile: Lockfile): string {
  const normalized: Lockfile = {
    version: 1,
    generatedAt: lockfile.generatedAt,
    packs: sortPacks(lockfile.packs)
  };
  return `${JSON.stringify(normalized, null, 2)}\n`;
}

export function writeLockfile(projectDir: string, lockfile: Lockfile): void {
  writeFileSync(join(projectDir, LOCKFILE_FILE), serializeLockfile(lockfile));
}

export function lockedVersion(lp: Pick<LockPack, "version" | "ref">): string | undefined {
  if (lp.version) return lp.version;
  const stripped = lp.ref?.replace(/^v/, "");
  return stripped && valid(stripped) ? stripped : undefined;
}
