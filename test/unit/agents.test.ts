import { describe, expect, it } from "vitest";
import { resolveAgentTargets } from "../../src/core/agents.js";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

describe("resolveAgentTargets", () => {
  it("returns default global paths for a known agent", () => {
    const home = "/home/tester";
    const targets = resolveAgentTargets(["claude-code"], { home, projectDir: null });
    expect(targets).toEqual([
      { agent: "claude-code", dir: join(home, ".claude", "skills") }
    ]);
  });

  it("shared resolves to ~/.agents/skills", () => {
    const targets = resolveAgentTargets(["shared"], { home: "/h", projectDir: null });
    expect(targets[0].dir).toBe(join("/h", ".agents", "skills"));
  });

  it("project scope prefixes .<agent>/skills under projectDir", () => {
    const targets = resolveAgentTargets([{ agent: "cursor", scope: "project" }], {
      home: "/h",
      projectDir: "/proj"
    });
    expect(targets[0].dir).toBe(join("/proj", ".cursor", "skills"));
  });

  it("deduplicates identical dirs across agents", () => {
    const targets = resolveAgentTargets(["claude-code", "shared"], {
      home: "/h",
      projectDir: null,
      overrides: { "claude-code": { globalDir: "/h/.agents/skills" } }
    });
    expect(targets).toHaveLength(1);
  });

  it("applies per-agent config overrides", () => {
    const targets = resolveAgentTargets(["opencode"], {
      home: "/h",
      projectDir: null,
      overrides: { opencode: { globalDir: "/custom/skills" } }
    });
    expect(targets[0].dir).toBe("/custom/skills");
  });

  it("rejects unknown agents at runtime", () => {
    expect(() =>
      resolveAgentTargets(["warp" as never], { home: "/h", projectDir: null })
    ).toThrow(/unknown agent/i);
  });

  it("detects existing agent dirs on the machine", async () => {
    const { detectAgents } = await import("../../src/core/agents.js");
    const home = await mkdtemp(join(tmpdir(), "skpkg-home-"));
    await import("node:fs/promises").then((fs) =>
      fs.mkdir(join(home, ".claude", "skills"), { recursive: true })
    );
    const detected = detectAgents(home);
    expect(detected).toContain("claude-code");
    expect(detected).not.toContain("codex");
  });
});
