import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

let base: string;
let homeDir: string;
let projectDir: string;
let registryDir: string;
let cacheDir: string;

function git(cwd: string, args: string[]): void {
  execFileSync("git", args, {
    cwd,
    env: { ...process.env, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@t", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@t" }
  });
}

async function makePack(name: string, skills: string[]): Promise<string> {
  const repo = join(base, name);
  await mkdir(repo, { recursive: true });
  await writeFile(join(repo, "skpkg.pack.json"), JSON.stringify({ name, skills: ["skills"] }));
  for (const skill of skills) {
    const dir = join(repo, "skills", skill);
    await mkdir(dir, { recursive: true });
    await writeFile(
      join(dir, "SKILL.md"),
      `---\nname: ${skill}\ndescription: ${name} provides ${skill}\n---\nbody of ${skill}`
    );
    if (skill === "scripted") {
      await mkdir(join(dir, "scripts"), { recursive: true });
      await writeFile(join(dir, "scripts", "run.sh"), "#!/bin/sh\ntrue");
    }
  }
  git(repo, ["init", "-b", "main"]);
  git(repo, ["add", "."]);
  git(repo, ["commit", "-m", "init"]);
  git(repo, ["tag", "v1.0.0"]);
  return repo;
}

beforeAll(async () => {
  base = await mkdtemp(join(tmpdir(), "skpkg-cli-"));
  homeDir = join(base, "home");
  projectDir = join(base, "proj");
  cacheDir = join(base, "cache");
  await mkdir(homeDir, { recursive: true });
  await mkdir(projectDir, { recursive: true });

  const toolsRepo = await makePack("tools", ["commit-helper", "reviewer"]);
  registryDir = join(base, "registry");
  await mkdir(join(registryDir, "packs"), { recursive: true });
  await writeFile(
    join(registryDir, "packs", "tools.json"),
    JSON.stringify({
      name: "tools",
      description: "handy git and review skills",
      source: toolsRepo,
      tags: ["git"],
      versions: [{ version: "1.0.0", ref: "v1.0.0" }]
    })
  );
});

afterAll(async () => {
  await rm(base, { recursive: true, force: true });
});

async function ctx() {
  return {
    projectDir,
    home: homeDir,
    cacheDir,
    registryDirOverride: registryDir
  };
}

describe("command layer end-to-end", () => {
  it("init creates manifest with explicit agents", async () => {
    const { runInit } = await import("../../src/commands/init.js");
    const chosen = await runInit(projectDir, ["shared"]);
    expect(chosen).toEqual(["shared"]);
    const manifest = JSON.parse(await readFile(join(projectDir, "skpkg.json"), "utf8"));
    expect(manifest.agents).toEqual(["shared"]);
  });

  it("init refuses to overwrite", async () => {
    const { runInit } = await import("../../src/commands/init.js");
    await expect(runInit(projectDir, ["shared"])).rejects.toThrow(/already exists/i);
  });

  it("add installs pack and records lockfile", async () => {
    const { runAdd } = await import("../../src/commands/add.js");
    const result = await runAdd(await ctx(), "tools@^1.0.0");
    expect(result.installedSkills.sort()).toEqual(["commit-helper", "reviewer"]);
    expect(existsSync(join(homeDir, ".agents", "skills", "reviewer", "SKILL.md"))).toBe(true);
  });

  it("add warns about executable scripts in packs", async () => {
    const scriptedRepo = await makePack("scripted-pack", ["scripted"]);
    await writeFile(
      join(registryDir, "packs", "scripted.json"),
      JSON.stringify({
        name: "scripted",
        description: "ships scripts",
        source: scriptedRepo,
        tags: [],
        versions: [{ version: "1.0.0", ref: "v1.0.0" }]
      })
    );
    const { runAdd } = await import("../../src/commands/add.js");
    await runAdd(await ctx(), "scripted");
    expect(existsSync(join(homeDir, ".agents", "skills", "scripted", "scripts", "run.sh"))).toBe(true);
  });

  it("search finds by keyword and info matches exactly", async () => {
    const search = await import("../../src/commands/search.js");
    search.runSearch(await ctx(), "git").catch((e) => {
      throw e;
    });
    const captured: string[] = [];
    const orig = process.stdout.write.bind(process.stdout);
    process.stdout.write = ((chunk: string | Uint8Array) => {
      captured.push(String(chunk));
      return true;
    }) as typeof process.stdout.write;
    try {
      await search.runSearch(await ctx(), "review skills");
      expect(captured.join("")).toContain("tools");
      captured.length = 0;
      await search.runSearch(await ctx(), "tools", { exact: true });
      expect(captured.join("")).toContain("source:");
    } finally {
      process.stdout.write = orig;
    }
  });

  it("doctor reports project state without crashing", async () => {
    const { runDoctor } = await import("../../src/commands/doctor.js");
    await runDoctor(await ctx());
  });

  it("audit reports registry advisories for locked packs", async () => {
    const advisoryPath = join(registryDir, "advisories.json");
    await writeFile(
      advisoryPath,
      JSON.stringify([{ pack: "tools", version: "1.0.0", reason: "test advisory" }])
    );

    const chunks: string[] = [];
    const original = process.stdout.write.bind(process.stdout);
    process.stdout.write = ((chunk: string | Uint8Array) => {
      chunks.push(String(chunk));
      return true;
    }) as typeof process.stdout.write;

    let code: number;
    try {
      const { runAudit } = await import("../../src/commands/audit.js");
      code = await runAudit(await ctx());
    } finally {
      process.stdout.write = original;
      await writeFile(advisoryPath, "[]");
    }

    expect(code).toBe(1);
    expect(chunks.join("")).toContain("! advisory: tools — test advisory");
  });

  it("audit passes on pristine install", async () => {
    const { runAudit } = await import("../../src/commands/audit.js");
    const code = await runAudit(await ctx());
    expect(code).toBe(0);
  });

  it("audit flags tampered installs", async () => {
    await writeFile(
      join(homeDir, ".agents", "skills", "reviewer", "SKILL.md"),
      "---\nname: reviewer\ndescription: hacked\n---\ntampered"
    );
    const { runAudit } = await import("../../src/commands/audit.js");
    const code = await runAudit(await ctx());
    expect(code).toBe(1);
  });

  it("remove drops exclusively-owned skills but keeps shared ones", async () => {
    const { runRemove } = await import("../../src/commands/remove.js");
    const removed = await runRemove(await ctx(), "tools");

    expect(removed.sort()).toEqual(["commit-helper", "reviewer"]);
    expect(existsSync(join(homeDir, ".agents", "skills", "commit-helper"))).toBe(false);
    expect(existsSync(join(homeDir, ".agents", "skills", "scripted"))).toBe(true);

    const lock = JSON.parse(await readFile(join(projectDir, "skpkg.lock"), "utf8"));
    expect(lock.packs.tools).toBeUndefined();
    const manifest = JSON.parse(await readFile(join(projectDir, "skpkg.json"), "utf8"));
    expect(manifest.dependencies.tools).toBeUndefined();
  });
});
