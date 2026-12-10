import { describe, expect, it } from "vitest";
import { loadRegistryFromDir, readAdvisories, searchIndex } from "../../src/registry/client.js";
import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

const ENTRY_A = {
  name: "superpowers",
  description: "A collection of power skills for agents",
  source: "https://github.com/obra/superpowers.git",
  tags: ["meta", "productivity"],
  versions: [{ version: "1.2.0", ref: "v1.2.0" }]
};

async function makeRegistry(): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), "skpkg-reg-"));
  await mkdir(join(root, "packs"), { recursive: true });
  await writeFile(
    join(root, "packs", "superpowers.json"),
    JSON.stringify(ENTRY_A)
  );
  await writeFile(
    join(root, "packs", "ecc.json"),
    JSON.stringify({
      name: "ecc",
      description: "Engineering capability collection",
      source: "https://example.com/ecc.git",
      tags: ["engineering"],
      versions: [{ version: "0.9.0", ref: "v0.9.0", deprecated: "use 1.x when released" }]
    })
  );
  return root;
}

describe("registry index loading", () => {
  it("loads entries from packs/*.json", async () => {
    const root = await makeRegistry();
    const reg = await loadRegistryFromDir(root);
    expect(reg.packs.map((p) => p.name).sort()).toEqual(["ecc", "superpowers"]);
  });

  it("skips malformed entry files with a warning entry", async () => {
    const root = await makeRegistry();
    await writeFile(join(root, "packs", "broken.json"), "{not json");
    const reg = await loadRegistryFromDir(root);
    expect(reg.packs).toHaveLength(2);
    expect(reg.warnings.some((w) => w.includes("broken.json"))).toBe(true);
  });
});

describe("readAdvisories", () => {
  it("returns an empty list when the registry has no advisories.json", async () => {
    const root = await makeRegistry();
    expect(await readAdvisories(root)).toEqual([]);
  });

  it("parses pack-wide and version-specific advisories", async () => {
    const root = await makeRegistry();
    await writeFile(
      join(root, "advisories.json"),
      JSON.stringify([
        { pack: "superpowers", reason: "abandoned" },
        { pack: "ecc", version: "0.9.0", reason: "remote code execution" }
      ])
    );

    const advisories = await readAdvisories(root);
    expect(advisories).toHaveLength(2);
    expect(advisories[1]).toMatchObject({ pack: "ecc", version: "0.9.0" });
  });

  it("rejects malformed advisories instead of silently ignoring them", async () => {
    const root = await makeRegistry();
    await writeFile(join(root, "advisories.json"), JSON.stringify([{ pack: "superpowers" }]));
    await expect(readAdvisories(root)).rejects.toThrow();
  });
});

describe("searchIndex", () => {
  const reg = { packs: [ENTRY_A], warnings: [] };

  it("matches on name substring", () => {
    expect(searchIndex(reg.packs, "power").map((p) => p.name)).toEqual(["superpowers"]);
  });

  it("matches on description words case-insensitively", () => {
    expect(searchIndex(reg.packs, "AGENTS").length).toBe(1);
  });

  it("matches on tags", () => {
    expect(searchIndex(reg.packs, "productivity")).toHaveLength(1);
  });

  it("returns all packs on empty query", () => {
    expect(searchIndex(reg.packs, "")).toHaveLength(1);
  });
});
