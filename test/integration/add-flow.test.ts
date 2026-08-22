import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

let base: string;
let homeDir: string;
let projectDir: string;
const registryPacks: string[] = [];

function git(cwd: string, args: string[]): void {
  execFileSync("git", args, {
    cwd,
    env: {
      ...process.env,
      GIT_AUTHOR_NAME: "t",
      GIT_AUTHOR_EMAIL: "t@t",
      GIT_COMMITTER_NAME: "t",
      GIT_COMMITTER_EMAIL: "t@t"
    }
  });
}

async function makePackRepo(
  name: string,
  skills: Record<string, string>,
  version: string
): Promise<string> {
  const repo = join(base, name);
  await mkdir(repo, { recursive: true });
  await writeFile(join(repo, "skpkg.pack.json"), JSON.stringify({ name, skills: ["skills"] }));
  for (const [skillName, body] of Object.entries(skills)) {
    const dir = join(repo, "skills", skillName);
    await mkdir(dir, { recursive: true });
    await writeFile(
      join(dir, "SKILL.md"),
      `---\nname: ${skillName}\ndescription: ${name} skill\n---\n${body}`
    );
  }
  git(repo, ["init", "-b", "main"]);
  git(repo, ["add", "."]);
  git(repo, ["commit", "-m", "v" + version]);
  git(repo, ["tag", "v" + version]);
  return repo;
}

async function makeRegistry(entries: unknown[]): Promise<string> {
  const root = join(base, "registry");
  await mkdir(join(root, "packs"), { recursive: true });
  for (const entry of entries) {
    const e = entry as { name: string };
    await writeFile(join(root, "packs", `${e.name}.json`), JSON.stringify(entry));
  }
  return root;
}

async function setup(): Promise<void> {
  base = await mkdtemp(join(tmpdir(), "skpkg-e2e-"));
  homeDir = join(base, "home");
  projectDir = join(base, "proj");
  await mkdir(homeDir, { recursive: true });
  await mkdir(projectDir, { recursive: true });

  const alphaRepo = await makePackRepo("pack-alpha", { dup: "alpha-dup", "a-only": "a" }, "1.0.0");
  const betaRepo = await makePackRepo("pack-beta", { dup: "beta-dup" }, "1.0.0");
  registryPacks.push(alphaRepo, betaRepo);

  const registryDir = await makeRegistry([
    {
      name: "pack-alpha",
      description: "alpha test pack",
      source: alphaRepo,
      tags: [],
      versions: [{ version: "1.0.0", ref: "v1.0.0" }]
    },
    {
      name: "pack-beta",
      description: "beta test pack",
      source: betaRepo,
      tags: [],
      versions: [{ version: "1.0.0", ref: "v1.0.0" }]
    }
  ]);

  await writeFile(
    join(projectDir, "skpkg.json"),
    JSON.stringify({ version: 1, agents: ["shared"], dependencies: {}, overrides: {} })
  );

  process.env.SKPKG_REGISTRY_DIR_OVERRIDE = registryDir;
  process.env.HOME = homeDir;
}

beforeAll(setup);
afterAll(async () => {
  delete process.env.SKPKG_REGISTRY_DIR_OVERRIDE;
  delete process.env.HOME;
  await rm(base, { recursive: true, force: true });
});

async function freshModules() {
  const t = await import("../../src/core/project.js");
  return t;
}

describe("add → conflict → override flow", () => {
  it("installs first pack cleanly into shared target with lockfile", async () => {
    const { addPack } = await freshModules();
    const result = await addPack({
      projectDir,
      spec: "pack-alpha",
      cacheDir: join(base, "cache"),
      registryDirOverride: process.env.SKPKG_REGISTRY_DIR_OVERRIDE!,
      home: homeDir
    });

    expect(result.installedSkills.sort()).toEqual(["a-only", "dup"]);
    const dupBody = await readFile(
      join(homeDir, ".agents", "skills", "dup", "SKILL.md"),
      "utf8"
    );
    expect(dupBody).toContain("alpha-dup");

    const lock = JSON.parse(await readFile(join(projectDir, "skpkg.lock"), "utf8"));
    expect(lock.packs["pack-alpha"].source).toBe("registry-range");
    expect(lock.packs["pack-alpha"].skills.map((s: { name: string }) => s.name).sort()).toEqual([
      "a-only",
      "dup"
    ]);
    for (const s of lock.packs["pack-alpha"].skills) {
      expect(s.hash).toMatch(/^sha256-[a-f0-9]{64}$/);
    }
  });

  it("hard-errors when second pack collides on skill name", async () => {
    const { addPack, ConflictErrorClass } = await freshModules();
    await expect(
      addPack({
        projectDir,
        spec: "pack-beta",
        cacheDir: join(base, "cache"),
        registryDirOverride: process.env.SKPKG_REGISTRY_DIR_OVERRIDE!,
        home: homeDir
      })
    ).rejects.toThrow(/conflict[\s\S]*"dup"[\s\S]*override/i);
    expect(ConflictErrorClass).toBeDefined();
  });

  it("resolves collision via override excluding pack-alpha", async () => {
    const manifestPath = join(projectDir, "skpkg.json");
    const manifest = JSON.parse(await readFile(manifestPath, "utf8"));
    manifest.overrides.dup = { exclude: ["pack-alpha"] };
    await writeFile(manifestPath, JSON.stringify(manifest));

    const { addPack } = await freshModules();
    await addPack({
      projectDir,
      spec: "pack-beta",
      cacheDir: join(base, "cache"),
      registryDirOverride: process.env.SKPKG_REGISTRY_DIR_OVERRIDE!,
      home: homeDir
    });

    const dupBody = await readFile(
      join(homeDir, ".agents", "skills", "dup", "SKILL.md"),
      "utf8"
    );
    expect(dupBody).toContain("beta-dup");

    const lock = JSON.parse(await readFile(join(projectDir, "skpkg.lock"), "utf8"));
    expect(lock.packs["pack-beta"].exclusions).toContainEqual({
      skillName: "dup",
      excludedPack: "pack-alpha"
    });
  });

  it("reinstall from lockfile reproduces identical hashes", async () => {
    const { installFromLockfile } = await freshModules();
    const before = JSON.parse(await readFile(join(projectDir, "skpkg.lock"), "utf8"));
    const dupHashBefore = before.packs["pack-beta"].skills.find(
      (s: { name: string }) => s.name === "dup"
    )?.hash;

    rmSyncIfExists(join(homeDir, ".agents", "skills", "a-only"));

    await installFromLockfile({
      projectDir,
      cacheDir: join(base, "cache"),
      registryDirOverride: process.env.SKPKG_REGISTRY_DIR_OVERRIDE!,
      home: homeDir
    });

    expect(existsSync(join(homeDir, ".agents", "skills", "a-only"))).toBe(true);
    expect(dupHashBefore).toBeDefined();
    const after = JSON.parse(await readFile(join(projectDir, "skpkg.lock"), "utf8"));
    const dupHashAfter = after.packs["pack-beta"].skills.find(
      (s: { name: string }) => s.name === "dup"
    )?.hash;
    expect(dupHashAfter).toBe(dupHashBefore);

    const dupOnDisk = await readFile(
      join(homeDir, ".agents", "skills", "dup", "SKILL.md"),
      "utf8"
    );
    expect(dupOnDisk).toContain("beta-dup");
    expect(after.packs["pack-alpha"].skills.map((s: { name: string }) => s.name)).toEqual(["a-only"]);
  });
});

import { rmSync } from "node:fs";

function rmSyncIfExists(p: string): void {
  rmSync(p, { recursive: true, force: true });
}
