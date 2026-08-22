# Changelog — skpkg

All notable changes are documented here.
Format: [Keep a Changelog](https://keepachangelog.com/), semver versioning.

## [0.1.1] - 2026-08-22

### Fixed
- **Installed binary was silently inert**: `dist/cli.js` gated execution on an
  argv-basename comparison that never matched through npm's `.bin` symlink.
  Replaced with dedicated `dist/bin.js` entrypoint (shebang + unconditional
  `main()`); `cli.js` now only exports `main`.
- `--version` hardcoded 0.1.0; now reads from package.json via `createRequire`.

## [0.1.0] - 2026-08-22 (npm: @limjonathan/skpkg)

### Changed
- Published to npm as scoped `@limjonathan/skpkg` — unscoped `skpkg` was
  rejected by npm's typosquatting protection (similar to existing `sk_pkg`).
  The installed **binary is still `skpkg`**; only npm coordinates are scoped.

### Added
- Core data model: `skpkg.json` manifest (zod-validated, agent targets, dep
  specs: semver range / git url / object form) and `skpkg.lock` lockfile
  (commit SHAs, per-skill sha256 hashes, install targets, conflict exclusions).
- Pack discovery: `skpkg.pack.json` declared paths or convention-based
  `**/SKILL.md` scan (ignores .git/node_modules); frontmatter name fallback.
- Resolver: semver ranges over registry versions with automatic **git-tag
  discovery** when a registry entry has no curated versions; transitive pack
  dependencies via worklist; cross-dependent constraint verification.
- Conflict engine: duplicate skill names across packs hard-error with fix
  suggestion; explicit `overrides.<skill>.exclude` resolution recorded in
  lockfile; loser-pack scrubbing keeps lock consistent across reinstalls.
- Installer: same-device staging + atomic rename (EXDEV-safe), unmanaged
  directory protection with two-phase pre-flight (all-or-nothing per run),
  per-skill SHA256 hashing, executable-scripts / sensitive-file warnings.
- Multi-agent targets: claude-code, opencode, codex, cursor, shared
  (`~/.agents/skills`) with auto-detection at `init`.
- Git source layer: cached clones keyed by URL hash, tag checkout, commit pin,
  safe-URL assertion, remote tag listing.
- Registry client: catalog = plain JSON files in a git repo; malformed entries
  skipped with warnings; keyword search over name/description/tags.
- CLI: init, add, install, remove, list (--json), search, info, doctor, audit;
  typed exit codes 0/1/2.
- Audit: integrity check of every installed skill vs locked hash +
  advisories.json deprecation warnings; CI-friendly exit code 1 on findings.
- Tests: 89 unit/integration tests incl. full add → conflict → override →
  reinstall E2E against real fixture git repos; coverage gate ≥80%.
- CI workflow (test matrix ubuntu/macos × node 20/22).

### Fixed
- EXDEV crash when staging across filesystems (/tmp → /home): staging now
  happens on the target device.

### Dogfood (this machine)
- Seeded `~/Projects/skills/skpkg-registry` with real entries
  (obra/superpowers v6.3.0, mattpocock/skills v1.2.3).
- `~/Projects/system/skillpacks` manages 49 skills across both packs into
  `~/.agents/skills`; tamper-detect → reinstall round-trip verified live.
- 16 pre-existing hand-cloned skills moved to
  `~/.agents/skills-pre-skpkg-backup-2026-08-22/` before adoption.
