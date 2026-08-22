import { describe, expect, it } from "vitest";
import { detectSkillConflicts } from "../../src/core/conflicts.js";
import type { SkillRef } from "../../src/core/conflicts.js";

const ref = (skillName: string, pack: string, path: string): SkillRef => ({
  skillName,
  pack,
  path
});

describe("detectSkillConflicts", () => {
  it("reports no conflicts for unique skills", () => {
    const r = detectSkillConflicts([ref("a", "pack1", "skills/a"), ref("b", "pack1", "skills/b")], {});
    expect(r.unresolved).toHaveLength(0);
    expect(r.appliedExcludes).toHaveLength(0);
  });

  it("flags duplicate skill names across packs as unresolved by default", () => {
    const r = detectSkillConflicts(
      [ref("dup", "pack-a", "x"), ref("dup", "pack-b", "y")],
      {}
    );
    expect(r.conflicts).toEqual([
      { skillName: "dup", holders: expect.arrayContaining(["pack-a", "pack-b"]) }
    ]);
    expect(r.unresolved).toHaveLength(1);
  });

  it("applies override excludes and records resolutions", () => {
    const r = detectSkillConflicts(
      [ref("dup", "pack-a", "x"), ref("dup", "pack-b", "y")],
      { dup: { exclude: ["pack-a"] } }
    );
    expect(r.unresolved).toHaveLength(0);
    expect(r.appliedExcludes).toEqual([{ skillName: "dup", excludedPack: "pack-a" }]);
  });

  it("override excluding all holders still leaves unresolved", () => {
    const r = detectSkillConflicts(
      [ref("dup", "pack-a", "x"), ref("dup", "pack-b", "y")],
      { dup: { exclude: ["pack-a", "pack-b"] } }
    );
    expect(r.unresolved).toHaveLength(1);
  });

  it("same pack providing same name twice is a self-conflict", () => {
    const r = detectSkillConflicts([ref("dup", "pack-a", "one/"), ref("dup", "pack-a", "two/")], {});
    expect(r.unresolved[0].holders).toEqual(["pack-a"]);
  });

  it("ignores overrides for non-conflicting skills", () => {
    const r = detectSkillConflicts([ref("solo", "p1", "a/")], { solo: { exclude: ["ghost-pack"] } });
    expect(r.appliedExcludes).toHaveLength(0);
    expect(r.unresolved).toHaveLength(0);
  });
});
