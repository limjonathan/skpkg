import { describe, expect, it } from "vitest";
import { discoverPack } from "../../src/core/pack.js";
import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

async function makeSkill(root: string, relPath: string, frontmatterName?: string): Promise<string> {
  const dir = join(root, relPath);
  await mkdir(dir, { recursive: true });
  const fm = frontmatterName
    ? `---\nname: ${frontmatterName}\ndescription: test skill\n---\n\n# body`
    : `# no frontmatter`;
  await writeFile(join(dir, "SKILL.md"), fm);
  return dir;
}

describe("discoverPack", () => {
  it("finds skills by scanning **/SKILL.md", async () => {
    const root = await mkdtemp(join(tmpdir(), "skpkg-pack-"));
    const a = await makeSkill(root, "skills/alpha", "alpha-skill");
    const b = await makeSkill(root, "beta", undefined);

    const pack = await discoverPack(root, "my-pack");
    expect(pack.name).toBe("my-pack");
    expect(pack.skills.map((s) => s.dir).sort()).toEqual([a, b].sort());
    const beta = pack.skills.find((s) => s.dir === b);
    expect(beta?.name).toBe("beta");
    const alpha = pack.skills.find((s) => s.dir === a);
    expect(alpha?.name).toBe("alpha-skill");
  });

  it("ignores .git and node_modules", async () => {
    const root = await mkdtemp(join(tmpdir(), "skpkg-pack2-"));
    const real = await makeSkill(root, "skills/real", "real");
    await makeSkill(root, ".git/hooks/pre", "evil");
    await makeSkill(root, "node_modules/pkg/skill", "evil2");

    const pack = await discoverPack(root, "p");
    expect(pack.skills.map((s) => s.dir)).toEqual([real]);
  });

  it("uses skpkg.pack.json declared skill paths when present", async () => {
    const root = await mkdtemp(join(tmpdir(), "skpkg-pack3-"));
    const wanted = await makeSkill(root, "packs/wanted", "wanted");
    const ignored = await makeSkill(root, "other/ignored", "ignored");
    await writeFile(
      join(root, "skpkg.pack.json"),
      JSON.stringify({ name: "declared", skills: ["packs/wanted"] })
    );

    const pack = await discoverPack(root, "fallback-name");
    expect(pack.name).toBe("declared");
    expect(pack.skills.map((s) => s.dir)).toEqual([wanted]);
    expect(pack.skills).not.toContainEqual(expect.objectContaining({ dir: ignored }));
  });

  it("reads dependencies from skpkg.pack.json", async () => {
    const root = await mkdtemp(join(tmpdir(), "skpkg-pack4-"));
    await makeSkill(root, "s/x", "x");
    await writeFile(
      join(root, "skpkg.pack.json"),
      JSON.stringify({ name: "n", skills: ["s"], dependencies: { base: "^1.0.0" } })
    );
    const pack = await discoverPack(root, "fb");
    expect(pack.dependencies).toEqual({ base: "^1.0.0" });
  });

  it("throws when no skills found", async () => {
    const root = await mkdtemp(join(tmpdir(), "skpkg-pack5-"));
    await expect(discoverPack(root, "empty")).rejects.toThrow(/no skills/i);
  });
});
