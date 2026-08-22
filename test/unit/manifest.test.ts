import { describe, expect, it } from "vitest";
import { parseManifest, serializeManifest, type SkpkgManifest } from "../../src/core/manifest.js";

describe("parseManifest", () => {
  it("parses a minimal valid manifest", () => {
    const m = parseManifest({ version: 1, agents: ["claude-code"] });
    expect(m.version).toBe(1);
    expect(m.agents).toEqual(["claude-code"]);
    expect(m.dependencies).toEqual({});
    expect(m.overrides).toEqual({});
  });

  it("rejects missing version", () => {
    expect(() => parseManifest({ agents: [] })).toThrow();
  });

  it("rejects unknown agent names", () => {
    expect(() => parseManifest({ version: 1, agents: ["not-an-agent"] })).toThrow(/not-an-agent/);
  });

  it("accepts semver-range dependency strings", () => {
    const m = parseManifest({
      version: 1,
      agents: [],
      dependencies: { superpowers: "^1.2.0", pinned: "1.0.0" }
    });
    expect(m.dependencies.pinned).toEqual({ kind: "range", range: "1.0.0" });
    expect(m.dependencies.superpowers).toEqual({ kind: "range", range: "^1.2.0" });
  });

  it("accepts github shorthand string", () => {
    const m = parseManifest({
      version: 1,
      agents: [],
      dependencies: { ecc: "github:owner/ecc" }
    });
    expect(m.dependencies.ecc).toEqual({
      kind: "git",
      repoUrl: "https://github.com/owner/ecc.git",
      ref: undefined,
      path: "."
    });
  });

  it("accepts github shorthand with #ref", () => {
    const m = parseManifest({
      version: 1,
      agents: [],
      dependencies: { ecc: "github:owner/ecc#v2.0.0" }
    });
    expect(m.dependencies.ecc).toMatchObject({ repoUrl: "https://github.com/owner/ecc.git", ref: "v2.0.0" });
  });

  it("accepts object dependency form", () => {
    const m = parseManifest({
      version: 1,
      agents: [],
      dependencies: {
        mine: {
          git: "https://gitlab.com/a/b.git",
          ref: "main",
          path: "skills/pack-a",
          version: "^0.1.0"
        }
      }
    });
    expect(m.dependencies.mine).toEqual({
      kind: "git",
      repoUrl: "https://gitlab.com/a/b.git",
      ref: "main",
      path: "skills/pack-a",
      range: "^0.1.0"
    });
  });

  it("rejects invalid semver range strings", () => {
    expect(() =>
      parseManifest({ version: 1, agents: [], dependencies: { bad: "not a range!!" } })
    ).toThrow();
  });

  it("validates override shape", () => {
    const m = parseManifest({
      version: 1,
      agents: [],
      dependencies: {},
      overrides: { "dup-skill": { exclude: ["pack-b"] } }
    });
    expect(m.overrides["dup-skill"].exclude).toEqual(["pack-b"]);
  });

  it("roundtrips through serializeManifest", () => {
    const input = {
      version: 1 as const,
      name: "proj",
      agents: ["opencode" as const],
      dependencies: { a: "^1.0.0" },
      overrides: {}
    };
    const parsed = parseManifest(input);
    const text = serializeManifest(parsed);
    expect(JSON.parse(text)).toMatchObject({ version: 1, name: "proj", agents: ["opencode"] });
  });
});

describe("manifest file io", () => {
  it("reads from disk", async () => {
    const { readManifest } = await import("../../src/core/manifest.js");
    const { mkdtemp, writeFile } = await import("node:fs/promises");
    const { tmpdir } = await import("node:os");
    const { join } = await import("node:path");
    const dir = await mkdtemp(join(tmpdir(), "skpkg-man-"));
    await writeFile(
      join(dir, "skpkg.json"),
      JSON.stringify({ version: 1, agents: ["shared"] })
    );
    const m = await readManifest(dir);
    expect(m.agents).toEqual(["shared"]);
  });

  it("throws SkpkgUserError when skpkg.json missing", async () => {
    const { readManifest } = await import("../../src/core/manifest.js");
    const { mkdtemp } = await import("node:fs/promises");
    const { tmpdir } = await import("node:os");
    const { join } = await import("node:path");
    const dir = await mkdtemp(join(tmpdir(), "skpkg-none-"));
    expect(() => readManifest(dir)).toThrow(/no skpkg\.json/i);
  });

  it("returns null from findManifestRoot outside a project", async () => {
    const { findManifestRoot } = await import("../../src/core/manifest.js");
    const root = await findManifestRoot("/tmp/opencode-nonexistent-path-xyz");
    expect(root).toBeNull();
  });
});

describe("type completeness", () => {
  it("SkpkgManifest type accepts known shapes", () => {
    const m: SkpkgManifest = {
      version: 1,
      agents: ["claude-code", "cursor"],
      dependencies: {},
      overrides: {}
    };
    expect(m.agents.length).toBe(2);
  });
});
