import { rcompare, valid } from "semver";
import { listTags } from "../sources/git.js";
import type { IndexEntry, IndexVersion } from "../registry/client.js";

export async function availableVersions(entry: IndexEntry): Promise<IndexVersion[]> {
  if (entry.versions.length > 0) {
    return [...entry.versions].sort((a, b) => rcompare(a.version, b.version));
  }
  const tags = await listTags(entry.source);
  return tags
    .map((tag) => ({ version: tag.replace(/^v/, ""), ref: tag }))
    .filter((v) => valid(v.version))
    .sort((a, b) => rcompare(a.version, b.version));
}
