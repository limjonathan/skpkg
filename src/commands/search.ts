import type { CliContext } from "./context.js";
import { loadRegistryFromDir, searchIndex, getEntry } from "../registry/client.js";
import { fetchPack } from "../sources/git.js";
import { join } from "node:path";

export async function runSearch(
  ctx: CliContext,
  query: string,
  opts: { exact?: boolean } = {}
): Promise<void> {
  const registryDir =
    ctx.registryDirOverride ??
    (await fetchPack(
      { repoUrl: process.env.SKPKG_REGISTRY ?? "https://github.com/limjonathan/skpkg-registry.git" },
      join(ctx.cacheDir, "registry")
    )).dir;

  const registry = await loadRegistryFromDir(registryDir);
  const results = opts.exact
    ? [getEntry(registry.packs, query)].filter((e): e is NonNullable<typeof e> => e !== null)
    : searchIndex(registry.packs, query);

  if (results.length === 0) {
    process.stdout.write(`no packs match "${query}"\n`);
    return;
  }
  for (const entry of results) {
    process.stdout.write(`${entry.name} — ${entry.description}\n`);
    process.stdout.write(`  source: ${entry.source}\n`);
    if (entry.tags.length > 0) {
      process.stdout.write(`  tags: ${entry.tags.join(", ")}\n`);
    }
    const latest = entry.versions[entry.versions.length - 1];
    if (latest) {
      process.stdout.write(`  latest: ${latest.version}${latest.deprecated ? ` (deprecated: ${latest.deprecated})` : ""}\n`);
    }
  }
}
