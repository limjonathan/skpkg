import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { mkdtemp, rm, mkdir, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execFileSync } from "node:child_process";

let base: string;
let repoUrl: string;

beforeAll(async () => {
  base = await mkdtemp(join(tmpdir(), "skpkg-git-"));
  const origin = join(base, "origin");
  await mkdir(origin, { recursive: true });
  const run = (args: string[], cwd = origin) =>
    execFileSync("git", args, { cwd, env: { ...process.env, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@t", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@t" } });
  run(["init", "-b", "main"]);
  await writeFile(join(origin, "README.md"), "# pack");
  run(["add", "."]);
  run(["commit", "-m", "c1"]);
  run(["tag", "v1.0.0"]);
  await writeFile(join(origin, "skills", "x", "SKILL.md").replace("/skills/x", ""), "x");
  await mkdir(join(origin, "skills", "x"), { recursive: true });
  await writeFile(join(origin, "skills", "x", "SKILL.md"), "---\nname: x\n---\nx");
  run(["add", "."]);
  run(["commit", "-m", "c2"]);
  run(["tag", "v2.0.0"]);
  repoUrl = origin;
});

afterAll(async () => {
  await rm(base, { recursive: true, force: true });
});

describe("git source layer", () => {
  it("clones default branch and resolves HEAD commit", async () => {
    const { fetchPack } = await import("../../src/sources/git.js");
    const { dir, commit } = await fetchPack({ repoUrl, ref: undefined }, join(base, "cache"));
    expect(commit).toMatch(/^[a-f0-9]{40}$/);
    const { access } = await import("node:fs/promises");
    await access(join(dir, "skills", "x", "SKILL.md"));
  });

  it("checks out a specific tag", async () => {
    const { fetchPack } = await import("../../src/sources/git.js");
    const { dir, ref } = await fetchPack({ repoUrl, ref: "v1.0.0" }, join(base, "cache"));
    expect(ref).toBe("v1.0.0");
    const { access } = await import("node:fs/promises");
    await expect(access(join(dir, "skills"))).rejects.toThrow();
  });

  it("reuses cached checkout when same url+ref requested twice", async () => {
    const { fetchPack } = await import("../../src/sources/git.js");
    const first = await fetchPack({ repoUrl, ref: "v2.0.0" }, join(base, "cache"));
    const second = await fetchPack({ repoUrl, ref: "v2.0.0" }, join(base, "cache"));
    expect(first.dir).toBe(second.dir);
    expect(first.commit).toBe(second.commit);
  });

  it("lists tags of a repo", async () => {
    const { listTags } = await import("../../src/sources/git.js");
    const tags = await listTags(repoUrl);
    expect(tags.sort()).toEqual(["v1.0.0", "v2.0.0"]);
  });

  it("rejects non-https non-local urls", async () => {
    const { assertSafeRepoUrl } = await import("../../src/sources/git.js");
    expect(() => assertSafeRepoUrl("file:///etc/passwd")).toThrow(/file:\/\//);
    expect(() => assertSafeRepoUrl("https://github.com/a/b.git")).not.toThrow();
  });
});
