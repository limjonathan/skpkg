import { existsSync } from "node:fs";
import { readFile, readdir } from "node:fs/promises";
import { join } from "node:path";
import { z } from "zod";
import { SkpkgUserError } from "../core/errors.js";

const indexEntrySchema = z.object({
  name: z.string().regex(/^[a-z0-9][a-z0-9-]*$/),
  description: z.string(),
  source: z.string().min(1),
  tags: z.array(z.string()).default([]),
  homepage: z.string().optional(),
  versions: z
    .array(
      z.object({
        version: z.string(),
        ref: z.string().optional(),
        commit: z.string().optional(),
        deprecated: z.string().optional()
      })
    )
    .default([])
});

export interface IndexVersion {
  version: string;
  ref?: string;
  commit?: string;
  deprecated?: string;
}

export interface IndexEntry {
  name: string;
  description: string;
  source: string;
  tags: string[];
  homepage?: string;
  versions: IndexVersion[];
}

export interface RegistryIndex {
  packs: IndexEntry[];
  warnings: string[];
}

export async function loadRegistryFromDir(registryDir: string): Promise<RegistryIndex> {
  const packsDir = join(registryDir, "packs");
  if (!existsSync(packsDir)) {
    throw new SkpkgUserError(`registry at ${registryDir} has no packs/ directory`);
  }
  const files = (await readdir(packsDir)).filter((f) => f.endsWith(".json"));
  const packs: IndexEntry[] = [];
  const warnings: string[] = [];

  for (const file of files.sort()) {
    try {
      const raw = await readFile(join(packsDir, file), "utf8");
      packs.push(indexEntrySchema.parse(JSON.parse(raw)));
    } catch (err) {
      warnings.push(`skipped invalid registry entry ${file}: ${(err as Error).message}`);
    }
  }

  return { packs, warnings };
}

export interface Advisory {
  pack: string;
  version?: string;
  reason: string;
}

const advisorySchema = z.object({
  pack: z.string().min(1),
  version: z.string().optional(),
  reason: z.string().min(1)
});

export async function readAdvisories(registryDir: string): Promise<Advisory[]> {
  const path = join(registryDir, "advisories.json");
  if (!existsSync(path)) return [];
  const raw = await readFile(path, "utf8");
  return z.array(advisorySchema).parse(JSON.parse(raw));
}

export function searchIndex(entries: IndexEntry[], query: string): IndexEntry[] {
  const q = query.trim().toLowerCase();
  if (!q) return entries;
  const words = q.split(/\s+/);
  return entries.filter((entry) => {
    const haystack = [entry.name, entry.description, ...entry.tags].join(" ").toLowerCase();
    return words.every((w) => haystack.includes(w));
  });
}

export function getEntry(entries: IndexEntry[], name: string): IndexEntry | null {
  return entries.find((e) => e.name === name) ?? null;
}
