import { describe, expect, it } from "vitest";
import { parseFrontmatter } from "../../src/core/skillmd.js";

describe("parseFrontmatter", () => {
  it("parses yaml frontmatter from SKILL.md content", () => {
    const md = `---
name: my-skill
description: Does awesome things
---

# My Skill

Instructions here.
`;
    const fm = parseFrontmatter(md);
    expect(fm.data).toEqual({ name: "my-skill", description: "Does awesome things" });
    expect(fm.body.trim()).toBe("# My Skill\n\nInstructions here.");
  });

  it("returns empty data when no frontmatter", () => {
    const fm = parseFrontmatter("# Just a doc\n");
    expect(fm.data).toEqual({});
  });

  it("handles frontmatter without trailing delimiter as invalid", () => {
    expect(() => parseFrontmatter("---\nname: broken")).toThrow(/frontmatter/i);
  });

  it("rejects non-object frontmatter", () => {
    expect(() => parseFrontmatter("---\n- a\n- b\n---\nbody")).toThrow();
  });
});
