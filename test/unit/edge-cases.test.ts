import { describe, expect, it } from "vitest";
import { SkpkgInfraError, SkpkgUserError } from "../../src/core/errors.js";
import { normalizeGitUrl } from "../../src/core/manifest.js";

describe("error helpers", () => {
  it("formats non-Error causes", () => {
    const err = new SkpkgInfraError("boom", 42);
    expect(err.exitCode).toBe(2);
    expect(err.message).toContain("42");
    const plain = new SkpkgInfraError("just infra");
    expect(plain.message).toBe("just infra");
    const user = new SkpkgUserError("bad input");
    expect(user.exitCode).toBe(1);
  });
});

describe("normalizeGitUrl branches", () => {
  it("expands github shorthand and strips .git duplication", () => {
    expect(normalizeGitUrl("github:a/b")).toBe("https://github.com/a/b.git");
    expect(normalizeGitUrl("github:a/b.git")).toBe("https://github.com/a/b.git");
  });

  it("appends .git only for known hosts", () => {
    expect(normalizeGitUrl("https://github.com/a/b")).toBe("https://github.com/a/b.git");
    expect(normalizeGitUrl("https://example.com/a/b")).toBe("https://example.com/a/b");
    expect(normalizeGitUrl("https://github.com/a/b/")).toBe("https://github.com/a/b.git");
  });
});

describe("agents scope validation", () => {
  it("rejects project scope without projectDir", async () => {
    const { resolveAgentTargets } = await import("../../src/core/agents.js");
    expect(() =>
      resolveAgentTargets([{ agent: "cursor", scope: "project" }], { home: "/h", projectDir: null })
    ).toThrow(/no project directory/i);
  });
});

describe("pack name sanitization", () => {
  it("rejects names that cannot be sanitized", async () => {
    const { discoverPack } = await import("../../src/core/pack.js");
    const { mkdtemp } = await import("node:fs/promises");
    const { tmpdir } = await nodeOs();
    const dir = await mkdtemp(join(tmpdir(), "x-"));
    await expect(discoverPack(dir, "!!!")).rejects.toThrow(/derive valid pack name/i);
  });

  it("reports missing SKILL.md for declared path", async () => {
    const { discoverPack } = await import("../../src/core/pack.js");
    const { mkdir, mkdtemp, writeFile } = await import("node:fs/promises");
    const os = await nodeOs();
    const dir = await mkdtemp(join(os.tmpdir(), "y-"));
    await mkdir(join(dir, "empty"), { recursive: true });
    await writeFile(
      join(dir, "skpkg.pack.json"),
      JSON.stringify({ name: "p", skills: ["empty"] })
    );
    await expect(discoverPack(dir, "p")).rejects.toThrow(/has no SKILL\.md/i);
  });
});

import { tmpdir as nodeTmpdir } from "node:os";
import { join } from "node:path";

function nodeOs() {
  return Promise.resolve({ tmpdir: nodeTmpdir });
}
