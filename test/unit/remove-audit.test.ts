import { describe, expect, it } from "vitest";
import { planRemoval } from "../../src/core/remove.js";
import { mkdtemp, mkdir, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

const HASH = `sha256-${"a".repeat(64)}`;

function lockPack(resolved: string, skills: string[]) {
  return {
    resolved,
    source: "registry-range" as const,
    skills: skills.map((name) => ({ name, hash: HASH, installedTo: [`/t/${name}`] })),
    exclusions: []
  };
}

describe("planRemoval", () => {
  const lock = {
    version: 1 as const,
    generatedAt: "2026-08-22T00:00:00.000Z",
    packs: {
      alpha: lockPack("https://x/alpha.git", ["shared-skill", "alpha-only"]),
      beta: lockPack("https://x/beta.git", ["shared-skill", "beta-only"])
    }
  };

  it("keeps skills still provided by other packs", () => {
    const plan = planRemoval(lock, "alpha");
    expect(plan.removedSkills.map((s) => s.name).sort()).toEqual(["alpha-only"]);
    expect(plan.remainingPacks).toEqual(["beta"]);
    expect(plan.updatedLock.packs.alpha).toBeUndefined();
    expect(
      plan.updatedLock.packs.beta.skills.map((s) => s.name).sort()
    ).toEqual(["beta-only", "shared-skill"]);
  });

  it("removes exclusions pointing at the removed pack", () => {
    const lock2 = structuredClone(lock);
    lock2.packs.beta.exclusions = [{ skillName: "dup", excludedPack: "alpha" }];
    const plan = planRemoval(lock2, "alpha");
    expect(plan.updatedLock.packs.beta.exclusions).toEqual([]);
  });

  it("errors when removing unknown pack", () => {
    expect(() => planRemoval(lock, "ghost")).toThrow(/not found/i);
  });
});

describe("audit integrity", () => {
  it("detects drifted and missing installs", async () => {
    const { auditIntegrity } = await import("../../src/core/audit.js");
    const root = await mkdtemp(join(tmpdir(), "skpkg-audit-"));
    const good = join(root, "good");
    const drifted = join(root, "drifted");
    await mkdir(good, { recursive: true });
    await mkdir(drifted, { recursive: true });
    await writeFile(join(good, "SKILL.md"), "---\nname: g\n---\nstable");
    await writeFile(join(drifted, "SKILL.md"), "---\nname: d\n---\noriginal");

    const { hashSkillDir } = await import("../../src/core/installer.js");
    const goodHash = await hashSkillDir(good);
    const driftedHash = await hashSkillDir(drifted);
    await writeFile(join(drifted, "SKILL.md"), "---\nname: d\n---\nedited!");

    const findings = await auditIntegrity([
      { pack: "p1", name: "g", hash: goodHash, installedTo: [good] },
      { pack: "p1", name: "d", hash: driftedHash, installedTo: [drifted] },
      { pack: "p2", name: "gone", hash: HASH, installedTo: [join(root, "missing")] }
    ]);

    expect(findings).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ status: "ok", name: "g" }),
        expect.objectContaining({ status: "modified", name: "d" }),
        expect.objectContaining({ status: "missing", name: "gone" })
      ])
    );
  });
});
