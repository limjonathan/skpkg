# Changelog — skpkg

All notable changes are documented here.
Format: [Keep a Changelog](https://keepachangelog.com/), semver versioning.

## [0.2.0] - 2026-08-22

### Added
- **`skpkg outdated`** — compares every locked pack against registry versions,
  distinguishing *latest* from *latest compatible with your manifest range*.
  Handles pinned git refs (`pinned`) and unregistered packs (`unknown`) as
  distinct states. `--json` for tooling; exits `1` when anything is behind.
- **`skpkg update [packs...] [--latest]`** — moves packs forward. Without args
  updates every dependency; with names, only those. `--latest` ignores the
  manifest range and rewrites it to `^<newest>`, crossing majors deliberately.
- Scoped updates **pin non-target packs** to their locked version so unrelated
  packs never drift during `update <one-pack>` or `add <new-pack>`.
- Unchanged packs are **not reinstalled**: install is skipped when the resolved
  commit, surviving skill set, and on-disk directories all match.
- `core/versions.ts` — shared version discovery (curated `versions[]` or
  auto-discovered git tags), now used by both resolution and `outdated`.
- Lockfile records `version` and `path` per pack.
- **Registry advisories now actually work.** `audit` reads `advisories.json`
  from the registry and exits `1` on a match, matching either `version` or
  `ref`. It uses the existing registry cache, so `audit` stays offline-safe and
  never adds a network call. The registry repo now ships the file.

### Fixed
- **`skpkg <cmd> | head` crashed with an unhandled `EPIPE`.** Piping into
  `head`, `less`, or `grep -q` closed stdout early and dumped a stack trace.
  The bin entrypoint now exits quietly on `EPIPE`. This was reproducible 100%
  of the time and would have been the first thing a new user hit.
- **CI's build smoke test was a false green**: it ran `node dist/cli.js
  --version`, but `cli.js` no longer self-executes, so it printed nothing and
  exited `0`. It now runs `dist/bin.js` and asserts the version matches
  `package.json`.
- **Coverage artifacts were committed**, embedding the author's absolute home
  path in a public repo. `coverage/` is now gitignored and untracked.
- **Advisories were dead for every real user**: the check bailed unless
  `SKPKG_REGISTRY_DIR` was set, i.e. it only worked for local registry
  checkouts, so the default remote registry never consulted them. Dead code
  (`void registry`, `void deprecations`) removed with it.
- README referenced the unscoped `npx skpkg`, which 404s on npm; corrected to
  `npx @limjonathan/skpkg`, along with stale test counts, skill counts and
  `dist/cli.js` paths.
- **CI matrix** now covers Node 20/22/24 on Linux plus one macOS job. The old
  two-macOS matrix spent 15 minutes queueing and then failed to acquire an arm64
  runner, turning a green build red for infrastructure reasons. The
  deprecated Node-20 action runtime warning is also avoided.
- **Subpath packs round-trip**: `installFromLockfile` ignored a pack's `path`,
  so a dependency declared as `{ git, path: "skills/x" }` could not be
  reinstalled. `path` is now persisted and honoured.
- **Transitive range conflicts were silently ignored**: if two packs required
  incompatible versions of a shared dependency, whichever resolved first won
  with no warning. Now raises `ConflictError` naming the requester.
- **`install` skipped work after manual deletion**: the no-churn check only
  compared lockfile metadata, so deleting a skill directory then running
  `install` did nothing. It now also verifies the installed dirs exist.
- **Default registry URL** pointed at the nonexistent `skpkg/skpkg-registry`;
  now `limjonathan/skpkg-registry`, so `outdated`/`search` work with no env var.
- Manifest git URLs accept existing absolute local paths (matches what the git
  source layer already allowed, and makes air-gapped installs possible).
- `outdated` table columns size to content instead of fixed widths.

### Removed
- `core/resolver.ts` and its tests — a second, unused resolver implementation
  whose eager model (deps known before checkout) did not match reality, since a
  pack's dependencies are only discoverable after checkout. The one capability
  it had that mattered (cross-dependent constraint verification) is now in
  `resolvePackTree`.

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

## 2026-10-20 — Removed obsolete graphify workflow

- Removed references to the purged graphify tooling; repomix and normal code navigation remain.
