import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { join, relative } from "node:path";
import fg from "fast-glob";
import { z } from "zod";
import { SkpkgUserError } from "./errors.js";
import { parseFrontmatter } from "./skillmd.js";

const packManifestSchema = z.object({
  name: z.string().regex(/^[a-z0-9][a-z0-9-]*$/, "pack names are lowercase-hyphen"),
  description: z.string().optional(),
  skills: z.array(z.string()).min(1),
  dependencies: z.record(z.string(), z.string()).default({})
});

export interface DiscoveredSkill {
  name: string;
  dir: string;
  description: string | null;
}

export interface DiscoveredPack {
  name: string;
  dir: string;
  skills: DiscoveredSkill[];
  dependencies: Record<string, string>;
}

const SKILL_NAME_RE = /^[a-z0-9][a-z0-9_-]*$/;
const IGNORED = ["**/node_modules/**", "**/.git/**", "**/.venv/**", "**/dist/**"];

export async function discoverPack(packDir: string, fallbackName: string): Promise<DiscoveredPack> {
  let declaredPaths: string[] | null = null;
  let name = sanitizeFallback(fallbackName);
  let dependencies: Record<string, string> = {};

  const manifestFile = join(packDir, "skpkg.pack.json");
  try {
    const raw = await readFile(manifestFile, "utf8");
    const parsed = packManifestSchema.parse(JSON.parse(raw));
    name = parsed.name;
    declaredPaths = parsed.skills;
    dependencies = parsed.dependencies;
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== "ENOENT") {
      throw new SkpkgUserError(`invalid skpkg.pack.json in ${packDir}: ${(err as Error).message}`);
    }
  }

  let skillDirs: string[];
  if (declaredPaths) {
    skillDirs = [];
    for (const rel of declaredPaths) {
      const abs = join(packDir, rel);
      if (existsSync(join(abs, "SKILL.md"))) {
        skillDirs.push(abs);
        continue;
      }
      const nested = await fg("**/SKILL.md", {
        cwd: abs,
        absolute: true,
        ignore: IGNORED
      });
      if (nested.length === 0) {
        throw new SkpkgUserError(`declared skill path "${rel}" has no SKILL.md in ${packDir}`);
      }
      skillDirs.push(...nested.map((f) => f.replace(/\/SKILL\.md$/, "")));
    }
  } else {
    const found = await fg("**/SKILL.md", {
      cwd: packDir,
      absolute: true,
      ignore: IGNORED
    });
    skillDirs = found.map((f) => f.replace(/\/SKILL\.md$/, ""));
  }

  if (skillDirs.length === 0) {
    throw new SkpkgUserError(`no skills found in pack at ${packDir}`);
  }

  const skills: DiscoveredSkill[] = [];
  for (const dir of [...new Set(skillDirs)].sort()) {
    const content = await readFile(join(dir, "SKILL.md"), "utf8");
    const { data } = parseFrontmatter(content);
    const fmName = typeof data.name === "string" ? data.name : undefined;
    const skillName = fmName && SKILL_NAME_RE.test(fmName) ? fmName : relative(dir + "/..", dir).split(/[\\/]/).pop()!;
    const description = typeof data.description === "string" ? data.description : null;
    skills.push({ name: skillName, dir, description });
  }

  return { name, dir: packDir, skills, dependencies };
}

function sanitizeFallback(name: string): string {
  const cleaned = name.toLowerCase().replace(/[^a-z0-9-]+/g, "-").replace(/^-+|-+$/g, "");
  if (!cleaned || !/^[a-z0-9]/.test(cleaned)) {
    throw new SkpkgUserError(`cannot derive valid pack name from "${name}"`);
  }
  return cleaned;
}
