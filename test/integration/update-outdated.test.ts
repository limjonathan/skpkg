import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

let base: string;
let homeDir: string;
let registryDir: string;
let cacheDir: string;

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

interface PackSpec {
  name: string;
  skill: string;
  tags: string[];
  deps?: Record<string, string>;
  subPath?: string;
}

async function makeRepo(spec: PackSpec): Promise<string> {
  const repo = join(base, "repos", spec.name);
  await mkdir(repo, { recursive: true });
  const skillRoot = spec.subPath ?? ".";
  const skillDir = join(repo, skillRoot, "skills", spec.skill);
  await mkdir(skillDir, { recursive: true });
  if (spec.deps) {
    await writeFile(
      join(repo, skillRoot, "skpkg.pack.json"),
      JSON.stringify({ name: spec.name, skills: ["skills"], dependencies: spec.deps })
    );
  }
  await writeFile(
    join(skillDir, "SKILL.md"),
    `---\nname: ${spec.skill}\ndescription: ${spec.name} provides ${spec.skill}\n---\nbody v1`
  );
  git(repo, ["init", "-b", "main"]);
  git(repo, ["add", "."]);
  git(repo, ["commit", "-m", "v1"]);
  for (const tag of spec.tags) {
    if (tag !== spec.tags[0]) {
      await writeFile(
        join(skillDir, "SKILL.md"),
        `---\nname: ${spec.skill}\ndescription: ${spec.name} provides ${spec.skill}\n---\nbody ${tag}`
      );
      git(repo, ["add", "."]);
      git(repo, ["commit", "-m", tag]);
    }
    git(repo, ["tag", tag]);
  }
  return repo;
}

async function writeEntry(name: string, source: string): Promise<void> {
  await writeFile(
    join(registryDir, "packs", `${name}.json`),
    JSON.stringify({ name, description: `${name} pack`, source, tags: [], versions: [] })
  );
}

beforeAll(async () => {
  base = await mkdtemp(join(tmpdir(), "skpkg-upg-"));
  homeDir = join(base, "home");
  cacheDir = join(base, "cache");
  registryDir = join(base, "registry");
  await mkdir(homeDir, { recursive: true });
  await mkdir(join(registryDir, "packs"), { recursive: true });

  const toolRepo = await makeRepo({ name: "tool", skill: "tool-skill", tags: ["v1.0.0", "v1.1.0", "v2.0.0"] });
  const monoRepo = await makeRepo({
    name: "mono",
    skill: "mono-skill",
    tags: ["v0.1.0"],
    subPath: "skills/sub-pack"
  });
  const oldDepRepo = await makeRepo({
    name: "old-dep",
    skill: "old-dep-skill",
    tags: ["v1.0.0"],
    deps: { tool: "^1.0.0" }
  });
  const newDepRepo = await makeRepo({
    name: "new-dep",
    skill: "new-dep-skill",
    tags: ["v1.0.0"],
    deps: { tool: "^2.0.0" }
  });

  await writeEntry("tool", toolRepo);
  await writeEntry("mono", monoRepo);
  await writeEntry("old-dep", oldDepRepo);
  await writeEntry("new-dep", newDepRepo);
});

afterAll(async () => {
  await rm(base, { recursive: true, force: true });
});

function ctx(projectDir: string) {
  return { projectDir, home: join(projectDir, "home"), cacheDir, registryDirOverride: registryDir };
}

async function freshProject(name: string, agents: string[] = ["shared"]): Promise<string> {
  const dir = join(base, name);
  await mkdir(join(dir, "home"), { recursive: true });
  await writeFile(
    join(dir, "skpkg.json"),
    JSON.stringify({ version: 1, agents, dependencies: {}, overrides: {} })
  );
  return dir;
}

describe("subpath packs round-trip through the lockfile", () => {
  it("records path for git deps and reinstalls from it", async () => {
    const { installFromLockfile } = await import("../../src/core/project.js");
    const { updatePacks } = await import("../../src/core/upgrade.js");
    const projectDir = await freshProject("subpath");
    const monoRepo = join(base, "repos", "mono");

    await writeFile(
      join(projectDir, "skpkg.json"),
      JSON.stringify({
        version: 1,
        agents: ["shared"],
        dependencies: {
          "mono-sub": { git: monoRepo, ref: "v0.1.0", path: "skills/sub-pack" }
        },
        overrides: {}
      })
    );

    await updatePacks(ctx(projectDir), ["mono-sub"]);
    const lock = JSON.parse(await readFile(join(projectDir, "skpkg.lock"), "utf8"));
    expect(lock.packs["mono-sub"].path).toBe("skills/sub-pack");

    const installedFile = join(projectDir, "home", ".agents", "skills", "mono-skill", "SKILL.md");
    expect(existsSync(installedFile)).toBe(true);

    await rm(join(projectDir, "home", ".agents", "skills", "mono-skill"), { recursive: true, force: true });
    expect(existsSync(installedFile)).toBe(false);

    await installFromLockfile(ctx(projectDir));
    expect(existsSync(installedFile)).toBe(true);
    expect(await readFile(installedFile, "utf8")).toContain("mono provides mono-skill");
  });

  it("omits path for registry packs that need no subpath", async () => {
    const { addPack } = await import("../../src/core/project.js");
    const projectDir = await freshProject("subpath-none");
    await addPack({ ...ctx(projectDir), spec: "mono" });
    const lock = JSON.parse(await readFile(join(projectDir, "skpkg.lock"), "utf8"));
    expect(lock.packs.mono.path).toBeUndefined();
    expect(lock.packs.mono.version).toBe("0.1.0");
  });
});

describe("transitive range conflicts are rejected", () => {
  it("fails when two packs require incompatible versions of the same pack", async () => {
    const { addPack } = await import("../../src/core/project.js");
    const projectDir = await freshProject("transitive");

    await addPack({ ...ctx(projectDir), spec: "old-dep" });
    await expect(addPack({ ...ctx(projectDir), spec: "new-dep" })).rejects.toThrow(
      /version conflict for pack "tool"/i
    );

    const lock = JSON.parse(await readFile(join(projectDir, "skpkg.lock"), "utf8"));
    expect(lock.packs["new-dep"]).toBeUndefined();
    expect(lock.packs.tool.version).toBe("1.1.0");
  });
});

describe("outdated", () => {
  it("reports packs behind their latest version", async () => {
    const { addPack } = await import("../../src/core/project.js");
    const { findOutdated } = await import("../../src/core/upgrade.js");
    const projectDir = await freshProject("outdated");

    await addPack({ ...ctx(projectDir), spec: "tool@1.0.0" });
    const rows = await findOutdated(ctx(projectDir));
    const tool = rows.find((r) => r.pack === "tool");

    expect(tool).toMatchObject({
      pack: "tool",
      status: "outdated",
      current: "1.0.0",
      latest: "2.0.0",
      latestCompatible: "1.1.0",
      manifestRange: "^1.0.0"
    });
  });

  it("reports pinned git deps and unknown packs distinctly", async () => {
    const { addPack } = await import("../../src/core/project.js");
    const { findOutdated } = await import("../../src/core/upgrade.js");
    const projectDir = await freshProject("outdated-pinned");

    await addPack({ ...ctx(projectDir), spec: "mono" });
    const lock = JSON.parse(await readFile(join(projectDir, "skpkg.lock"), "utf8"));
    lock.packs.ghost = {
      resolved: "https://example.com/ghost.git",
      source: "git-ref",
      ref: "v9.9.9",
      skills: [{ name: "ghost-skill", hash: `sha256-${"a".repeat(64)}`, installedTo: [] }],
      exclusions: []
    };
    await writeFile(join(projectDir, "skpkg.lock"), JSON.stringify(lock));

    const rows = await findOutdated(ctx(projectDir));
    expect(rows.find((r) => r.pack === "ghost")?.status).toBe("unknown");
    expect(rows.find((r) => r.pack === "mono")?.status).toBe("current");
  });

  it("errors when there is no lockfile", async () => {
    const { findOutdated } = await import("../../src/core/upgrade.js");
    const projectDir = await freshProject("outdated-nolock");
    await expect(findOutdated(ctx(projectDir))).rejects.toThrow(/no skpkg\.lock/i);
  });
});

describe("update", () => {
  it("moves a target pack within its manifest range only", async () => {
    const { addPack } = await import("../../src/core/project.js");
    const { updatePacks } = await import("../../src/core/upgrade.js");
    const projectDir = await freshProject("update-range");

    await addPack({ ...ctx(projectDir), spec: "tool@1.0.0" });
    const before = JSON.parse(await readFile(join(projectDir, "skpkg.lock"), "utf8"));
    expect(before.packs.tool.version).toBe("1.0.0");

    const result = await updatePacks(ctx(projectDir), ["tool"]);
    expect(result.changed).toEqual([{ pack: "tool", from: "1.0.0", to: "1.1.0" }]);

    const manifest = JSON.parse(await readFile(join(projectDir, "skpkg.json"), "utf8"));
    expect(manifest.dependencies.tool).toBe("^1.0.0");

    const lock = JSON.parse(await readFile(join(projectDir, "skpkg.lock"), "utf8"));
    expect(lock.packs.tool.version).toBe("1.1.0");
  });

  it("--latest rewrites the manifest range and crosses majors", async () => {
    const { addPack } = await import("../../src/core/project.js");
    const { updatePacks } = await import("../../src/core/upgrade.js");
    const projectDir = await freshProject("update-latest");

    await addPack({ ...ctx(projectDir), spec: "tool@^1.0.0" });
    await updatePacks(ctx(projectDir), ["tool"], { latest: true });

    const manifest = JSON.parse(await readFile(join(projectDir, "skpkg.json"), "utf8"));
    expect(manifest.dependencies.tool).toBe("^2.0.0");

    const lock = JSON.parse(await readFile(join(projectDir, "skpkg.lock"), "utf8"));
    expect(lock.packs.tool.version).toBe("2.0.0");
    const body = await readFile(join(projectDir, "home", ".agents", "skills", "tool-skill", "SKILL.md"), "utf8");
    expect(body).toContain("body v2.0.0");
  });

  it("leaves non-target packs pinned during a scoped update", async () => {
    const { addPack } = await import("../../src/core/project.js");
    const { updatePacks } = await import("../../src/core/upgrade.js");
    const projectDir = await freshProject("update-scoped");

    await addPack({ ...ctx(projectDir), spec: "tool@1.0.0" });
    await addPack({ ...ctx(projectDir), spec: "mono" });
    await updatePacks(ctx(projectDir), ["mono"], { latest: true });

    const lock = JSON.parse(await readFile(join(projectDir, "skpkg.lock"), "utf8"));
    expect(lock.packs.tool.version).toBe("1.0.0");
  });

  it("rejects unknown dependency names", async () => {
    const { updatePacks } = await import("../../src/core/upgrade.js");
    const projectDir = await freshProject("update-unknown");
    await expect(updatePacks(ctx(projectDir), ["nope"])).rejects.toThrow(/not a dependency/i);
  });

  it("does not reinstall unchanged packs", async () => {
    const { addPack } = await import("../../src/core/project.js");
    const { updatePacks } = await import("../../src/core/upgrade.js");
    const projectDir = await freshProject("update-noop");

    await addPack({ ...ctx(projectDir), spec: "tool@^1.0.0" });
    const lockPath = join(projectDir, "skpkg.lock");
    const before = JSON.parse(await readFile(lockPath, "utf8"));
    const beforeHash = before.packs.tool.skills[0].hash;

    const result = await updatePacks(ctx(projectDir), []);
    expect(result.changed).toEqual([]);

    const after = JSON.parse(await readFile(lockPath, "utf8"));
    expect(after.packs.tool.skills[0].hash).toBe(beforeHash);
  });
});

describe("command layer", () => {
  async function capture(fn: () => Promise<number>): Promise<{ out: string; code: number }> {
    const chunks: string[] = [];
    const original = process.stdout.write.bind(process.stdout);
    process.stdout.write = ((chunk: string | Uint8Array) => {
      chunks.push(String(chunk));
      return true;
    }) as typeof process.stdout.write;
    try {
      const code = await fn();
      return { out: chunks.join(""), code };
    } finally {
      process.stdout.write = original;
    }
  }

  it("outdated exits 1 and renders a table when behind", async () => {
    const { addPack } = await import("../../src/core/project.js");
    const { runOutdated } = await import("../../src/commands/outdated.js");
    const projectDir = await freshProject("cmd-outdated");

    await addPack({ ...ctx(projectDir), spec: "tool@1.0.0" });
    const { out, code } = await capture(() => runOutdated(ctx(projectDir), false));

    expect(code).toBe(1);
    expect(out).toContain("PACK");
    expect(out).toContain("outdated");
    expect(out).toContain("2.0.0");
  });

  it("outdated --json emits parseable rows", async () => {
    const { addPack } = await import("../../src/core/project.js");
    const { runOutdated } = await import("../../src/commands/outdated.js");
    const projectDir = await freshProject("cmd-outdated-json");

    await addPack({ ...ctx(projectDir), spec: "tool@1.0.0" });
    const { out } = await capture(() => runOutdated(ctx(projectDir), true));
    const rows = JSON.parse(out);

    expect(rows[0]).toMatchObject({ pack: "tool", status: "outdated", current: "1.0.0" });
  });

  it("update prints changes and reports counts", async () => {
    const { addPack } = await import("../../src/core/project.js");
    const { runUpdate } = await import("../../src/commands/update.js");
    const projectDir = await freshProject("cmd-update");

    await addPack({ ...ctx(projectDir), spec: "tool@1.0.0" });
    const { out } = await capture(async () => {
      await runUpdate(ctx(projectDir), ["tool"]);
      return 0;
    });

    expect(out).toContain("tool: 1.0.0 -> 1.1.0");
  });

  it("update reports already-up-to-date", async () => {
    const { addPack } = await import("../../src/core/project.js");
    const { runUpdate } = await import("../../src/commands/update.js");
    const projectDir = await freshProject("cmd-update-noop");

    await addPack({ ...ctx(projectDir), spec: "tool@^1.0.0" });
    const { out } = await capture(async () => {
      await runUpdate(ctx(projectDir), []);
      return 0;
    });

    expect(out).toContain("already up to date");
  });
});
