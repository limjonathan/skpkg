import { describe, expect, it } from "vitest";
import { parseLockfile, serializeLockfile, type Lockfile } from "../../src/core/lockfile.js";

const HASH = `sha256-${"a".repeat(64)}`;

const sample: Lockfile = {
  version: 1,
  generatedAt: "2026-08-22T00:00:00.000Z",
  packs: {
    superpowers: {
      resolved: "https://github.com/obra/superpowers.git",
      ref: "v1.2.0",
      commit: "abc123",
      source: "registry-range",
      skills: [
        { name: "brainstorming", hash: HASH, installedTo: ["~/.claude/skills/brainstorming"] }
      ],
      exclusions: []
    }
  }
};

describe("lockfile schema", () => {
  it("parses a valid lockfile", () => {
    const lf = parseLockfile(JSON.stringify(sample));
    expect(lf.packs.superpowers.commit).toBe("abc123");
    expect(lf.packs.superpowers.skills[0].hash).toBe(HASH);
  });

  it("rejects missing fields", () => {
    expect(() => parseLockfile("{}")).toThrow();
    expect(() => parseLockfile('{"version":1,"packs":{"x":{}}}')).toThrow();
  });

  it("rejects bad hash format", () => {
    const broken = structuredClone(sample);
    broken.packs.superpowers.skills[0].hash = "sha256-aaa";
    expect(() => parseLockfile(JSON.stringify(broken))).toThrow(/sha256-/);
  });

  it("roundtrips deterministically with sorted keys", () => {
    const text = serializeLockfile(sample);
    const reparsed = parseLockfile(text);
    expect(serializeLockfile(reparsed)).toBe(text);
    expect(text.indexOf('"superpowers"')).toBeGreaterThan(-1);
  });
});
