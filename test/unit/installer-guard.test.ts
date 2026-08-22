import { describe, expect, it } from "vitest";
import { installSkillDir } from "../../src/core/installer.js";
import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

async function makeSkill(root: string): Promise<string> {
  const dir = join(root, "src", "guard");
  await mkdir(dir, { recursive: true });
  await writeFile(join(dir, "SKILL.md"), "---\nname: guard\n---\nx");
  return dir;
}

describe("unmanaged directory protection", () => {
  it("pre-flight rejects unmanaged targets before any copy happens", async () => {
    const root = await mkdtemp(join(tmpdir(), "skpkg-guard-"));
    const src = await makeSkill(root);
    const target = join(root, "t");
    await mkdir(join(target, "guard"), { recursive: true });
    await writeFile(join(target, "guard", "SKILL.md"), "hand-crafted");

    const { validateInstallable } = await import("../../src/core/installer.js");
    expect(() => validateInstallable(["guard"], [target])).toThrow(/unmanaged/i);
    expect(() =>
      validateInstallable(["guard", "fresh"], [target], { managedSkillNames: new Set(["guard"]) })
    ).not.toThrow();
    expect(readFileSync(join(target, "guard", "SKILL.md"), "utf8")).toBe("hand-crafted");
  });

  it("allows replacement when skill is in managed set", async () => {
    const root = await mkdtemp(join(tmpdir(), "skpkg-guard2-"));
    const src = await makeSkill(root);
    const target = join(root, "t");
    await mkdir(join(target, "guard"), { recursive: true });

    const { installedDir } = await installSkillDir(src, target, "guard", {
      managedSkillNames: new Set(["guard"])
    });
    expect(installedDir).toBe(join(target, "guard"));
  });
});
