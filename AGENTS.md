# AGENTS.md — skpkg

Package manager for AI agent **skill packs**. Git-native registry (zero infra),
lockfile, cross-pack conflict resolution, multi-agent install targets.

## Layout

```
src/
  cli.ts              # commander entrypoint — wiring only
  commands/           # one file per CLI command (context.ts shared helper)
  core/
    manifest.ts       # skpkg.json schema + read/write (zod)
    lockfile.ts       # skpkg.lock schema + read/write (zod), lockedVersion()
    pack.ts           # pack discovery: skpkg.pack.json or **/SKILL.md scan
    skillmd.ts        # SKILL.md frontmatter parser
    project.ts        # orchestration: resolvePackTree, addPack, installFromLockfile
    upgrade.ts        # findOutdated, updatePacks
    versions.ts       # availableVersions (curated versions[] or git tags)
    conflicts.ts      # duplicate-name detection + override application
    installer.ts      # atomic copy, sha256 hashing, unmanaged-dir guard
    agents.ts         # agent target table + machine detection
    audit.ts          # integrity findings vs locked hashes
    remove.ts         # removal planning (keeps skills owned by other packs)
  sources/git.ts      # clone/fetch/tag/SHA resolution against source repos
  registry/client.ts  # catalog loading from packs/*.json, search
test/
  unit/               # pure logic tests
  integration/        # temp-dir fake git repos, real fs installs, full flows
```

## Commands

```bash
npm run build          # tsc -> dist/
npm test               # vitest run
npm run test:coverage  # 80% threshold enforced in vitest.config.ts
npm run typecheck      # tsc --noEmit
```

## Conventions

- TypeScript strict mode, ESM (`"type": "module"`, Node16 module resolution).
- Immutable data patterns; no mutation of shared objects.
- zod validates every external input (manifests, lockfiles, frontmatter, registry entries).
- Errors: throw typed `SkpkgError` subclasses; CLI layer maps to exit codes
  (0 ok, 1 user error, 2 infra error).
- No comments unless non-obvious; no console.log outside command output paths.
- Files < 400 lines; extract when growing.

## Domain notes

- A **pack** is a git repo (or subpath) containing ≥1 skill dirs (dirs with SKILL.md).
- **Registry** = git repo of JSON index entries (`packs/<name>.json`) + advisories.
  Contribution = PR. Client caches clones under ~/.cache/skpkg/ keyed by URL hash.
- **Conflicts**: duplicate skill names across packs = hard error unless resolved via
  `overrides` in skpkg.json. Resolution recorded in lockfile; loser packs get scrubbed.
- Lockfile records: pack → commit SHA, ref, version, optional subpath, per-skill
  sha256, installedTo paths, exclusions.
- **Scoped resolution pins non-targets**: `add` and `update <one>` pin every other
  pack to its locked version, so unrelated packs never drift.
- **No-churn install**: a pack is skipped when resolved commit, surviving skill set,
  and on-disk dirs all match. `install` still reinstalls after manual deletion.
- Agent targets are all overridable because conventions drift:
  claude-code ~/.claude/skills · opencode ~/.opencode/skills · codex ~/.codex/skills ·
  cursor ~/.cursor/skills · shared ~/.agents/skills.
- **Only `src/bin.ts` is executable.** `src/cli.ts` exports `main()` and must not
  self-execute — importing it must be side-effect free. `bin.ts` also owns the
  `EPIPE` guard so `skpkg ... | head` exits quietly instead of crashing.
- **Advisories** (`advisories.json` in the registry) are read by `audit` from the
  registry *cache* via `cachedRegistryDir()`, never over the network, so `audit`
  works offline. `resolveRegistryDir()` is the fetching counterpart.
- Never execute pack content; skills are data. Warn when packs ship executable scripts/.
- **Unmanaged directory protection**: install refuses to overwrite dirs not recorded in
  the lockfile; pre-flight validates ALL skills before ANY copy (all-or-nothing runs).
- Env: SKPKG_REGISTRY_DIR (local catalog override), SKPKG_REGISTRY (remote url),
  SKPKG_CACHE_DIR.

## Dogfood state (this machine)

- Personal project: `~/Projects/system/skillpacks` → manages `~/.agents/skills`
  (superpowers v6.4.2, mattpocock-skills v1.2.3 — 50 skills).
- Registry: `~/Projects/skills/skpkg-registry` (git repo, PR-contributed).
- Pre-skpkg backups live in `~/.agents/skills-pre-skpkg-backup-2026-08-22/`.

## Session-start workflow

Before deep multi-file work: regenerate indexes if stale.

```bash
npx repomix . --output repomix-output.xml
```

