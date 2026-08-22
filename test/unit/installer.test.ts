import { describe, expect, it } from "vitest";
import { hashSkillDir, installSkillDir } from "../../src/core/installer.js";
import { chmod, mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

async function makeSkill(root: string): Promise<string> {
  const dir = join(root, "skill-src", "my-skill");
  await mkdir(dir, { recursive: true });
  await writeFile(join(dir, "SKILL.md"), "---\nname: my-skill\ndescription: d\n---\nbody");
  await mkdir(join(dir, "references"), { recursive: true });
  await writeFile(join(dir, "references", "api.md"), "# api");
  return dir;
}

describe("hashSkillDir", () => {
  it("is deterministic regardless of file creation order", async () => {
    const root1 = await mkdtemp(join(tmpdir(), "skpkg-h1-"));
    const root2 = await mkdtemp(join(tmpdir(), "skpkg-h2-"));
    const a = await makeSkill(root1);
    const b = await makeSkill(root2);
    expect(await hashSkillDir(a)).toBe(await hashSkillDir(b));
    expect(await hashSkillDir(a)).toMatch(/^sha256-[a-f0-9]{64}$/);
  });

  it("changes when content changes", async () => {
    const root = await mkdtemp(join(tmpdir(), "skpkg-h3-"));
    const dir = await makeSkill(root);
    const before = await hashSkillDir(dir);
    await writeFile(join(dir, "SKILL.md"), "changed");
    expect(await hashSkillDir(dir)).not.toBe(before);
  });
});

describe("installSkillDir", () => {
  it("copies skill into target dir and returns installed path", async () => {
    const root = await mkdtemp(join(tmpdir(), "skpkg-i1-"));
    const src = await makeSkill(root);
    const target = join(root, "targets", "skills");

    const { installedDir } = await installSkillDir(src, target, "my-skill");
    expect(installedDir).toBe(join(target, "my-skill"));
    const copied = await readFile(join(target, "my-skill", "SKILL.md"), "utf8");
    expect(copied).toContain("my-skill");
    expect(await readFile(join(target, "my-skill", "references", "api.md"), "utf8")).toBe("# api");
  });

  it("replaces an existing install atomically", async () => {
    const root = await mkdtemp(join(tmpdir(), "skpkg-i2-"));
    const src = await makeSkill(root);
    const target = join(root, "t");
    await installSkillDir(src, target, "my-skill");
    await writeFile(join(src, "NEWFILE.md"), "new");
    await installSkillDir(src, target, "my-skill", { managedSkillNames: new Set(["my-skill"]) });
    const { readdir } = await import("node:fs/promises");
    const entries = await readdir(join(target, "my-skill"));
    expect(entries.sort()).toEqual(["NEWFILE.md", "SKILL.md", "references"].sort());
  });

  it("rejects traversal in skill names", async () => {
    const root = await mkdtemp(join(tmpdir(), "skpkg-i3-"));
    const src = await makeSkill(root);
    await expect(installSkillDir(src, join(root, "t"), "../escape")).rejects.toThrow(/traversal/i);
  });
});
