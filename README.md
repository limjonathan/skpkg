<div align="center">

# 📦 skpkg

**Package manager for AI agent skill packs.**

[![CI](https://github.com/limjonathan/skpkg/actions/workflows/ci.yml/badge.svg)](https://github.com/limjonathan/skpkg/actions/workflows/ci.yml)
[![npm](https://img.shields.io/npm/v/@limjonathan/skpkg.svg)](https://www.npmjs.com/package/@limjonathan/skpkg)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
[![Node](https://img.shields.io/badge/node-%E2%89%A520-brightgreen.svg)](package.json)
[![Coverage](https://img.shields.io/badge/coverage-86%25-yellow.svg)](vitest.config.ts)

`npm`-style workflows for [Agent Skills](https://agentskills.io/) (`SKILL.md`)
across **Claude Code · opencode · Codex · Cursor · anything reading `~/.agents/skills`**

Git-native registry — **no server. No accounts. No infra.**

```bash
npx @limjonathan/skpkg init            # detect your agents
npx @limjonathan/skpkg add superpowers # install a whole pack of skills
npx @limjonathan/skpkg audit           # verify nothing was tampered with
```

</div>

---

## Why

Skill packs are exploding — but they live as scattered git repos with four
unsolved problems:

| Problem | skpkg's fix |
|:---|:---|
| 🔢 **No versioning** | semver ranges over git tags; exact commit pinned in `skpkg.lock` |
| ⚔️ **Conflicting packs** | duplicate skill names **hard-error** at resolve time; explicit `overrides`, recorded in the lockfile |
| 🔄 **No update story** | `add` re-resolves · `outdated` shows drift · `update` moves safely · `install` reproduces byte-for-byte |
| 🧩 **Fragmented agents** | one lockfile drives every agent's skill directory |

## Install

```bash
# via npx (no install)
npx @limjonathan/skpkg --help

# or globally — installs the `skpkg` command
npm install -g @limjonathan/skpkg
```

Requires Node ≥ 20.

## Quick start

```bash
$ skpkg init
created skpkg.json (agents: claude-code, opencode)
```

*(all examples below assume the global `skpkg` command)*

```bash
$ skpkg add superpowers
warning: pack ships executable scripts in brainstorming/scripts/ — review before trusting
installed brainstorming, dispatching-parallel-agents, executing-plans, …

$ skpkg list
superpowers@v7.0.2
  brainstorming
  diagnosing-superpowers
  dispatching-parallel-agents
  …

$ skpkg audit
15 skill(s) verified, 0 finding(s)
```

Commit `skpkg.json` + `skpkg.lock`. Any machine, any time:

```bash
git clone <your-project> && cd <your-project>
skpkg install          # byte-identical reproduction
```

## Concepts

```
┌─────────────┐   resolves    ┌──────────────────┐  clones  ┌─────────────────┐
│ skpkg.json  │ ────────────► │ skpkg-registry   │ ───────► │ pack git repos  │
│ (manifest)  │               │ packs/*.json     │          │ (SKILL.md dirs) │
└─────────────┘               └──────────────────┘          └─────────────────┘
      │                              ▲                              │
      │ writes                       │ advisories.json              │ sha256
      ▼                              │                              ▼
┌─────────────┐               ┌──────────────────┐          ┌─────────────────┐
│ skpkg.lock  │               │     audit        │ ◄─────── │ ~/.agents/skills│
│ (pinned)    │               │  (integrity)     │          │ + agent targets │
└─────────────┘               └──────────────────┘          └─────────────────┘
```

- **Pack** — a git repo containing ≥1 skill directories (dirs with `SKILL.md`),
  optionally described by `skpkg.pack.json`
- **Registry** — *just a git repo* of JSON entries (`packs/<name>.json`);
  contribution = pull request, like a Homebrew tap
- **Manifest** — `skpkg.json`: agent targets + pack dependencies
- **Lockfile** — `skpkg.lock`: resolved refs, commit SHAs, per-skill SHA256,
  install targets, conflict resolutions

## Conflict resolution, done honestly

Two packs shipping a skill with the same name is an **error**, never silent
last-write-wins:

```
error: skill conflicts detected:
  "tdd" provided by: pack-a, pack-b
    fix: skpkg.json overrides -> { "tdd": { "exclude": ["pack-a"] } }
```

Declare the winner once → the resolution is recorded in `skpkg.lock` → every
future `install` stays deterministic.

### Unmanaged directory protection 🛡️

skpkg refuses to touch directories it didn't install:

```
error: refusing to overwrite unmanaged directory "~/.agents/skills/tdd"
       — it was not installed by skpkg.
```

Your hand-cloned skills can never be clobbered.

## Agent targets

| Agent | Global dir |
|:---|:---|
| `claude-code` | `~/.claude/skills` |
| `opencode` | `~/.opencode/skills` |
| `codex` | `~/.codex/skills` |
| `cursor` | `~/.cursor/skills` |
| `shared` | `~/.agents/skills` |

Auto-detected at `init`. All paths overridable — conventions drift.

## CLI reference

| Command | Description |
|:---|:---|
| `skpkg init [--agents a,b]` | scaffold manifest (auto-detects installed agents) |
| `skpkg add <name>[@range] \| <git-url>` | resolve → conflict-check → install → lock |
| `skpkg install` | reproduce exactly what the lockfile pins |
| `skpkg update [packs...] [--latest]` | move packs forward; `--latest` crosses manifest ranges |
| `skpkg outdated [--json]` | show packs with newer versions available |
| `skpkg remove <pack>` | drop pack + its exclusively-owned skills |
| `skpkg list [--json]` | locked packs + skills |
| `skpkg search <query>` | search the registry index |
| `skpkg info <pack>` | exact entry details |
| `skpkg doctor` | inspect agent targets & project health |
| `skpkg audit` | integrity + registry advisories (offline, CI-friendly exit codes) |

Exit codes: `0` ok · `1` user error / findings · `2` infra error.

## Staying current

```bash
$ skpkg outdated
PACK               CURRENT  LATEST  STATUS
mattpocock-skills  1.2.3    1.3.2   outdated
superpowers        6.3.0    7.0.2   outdated (compatible: 6.4.2)
```

`outdated` separates **latest** from **latest compatible** so a major bump
never surprises you. It exits `1` when anything is behind — drop it in CI.

```bash
$ skpkg update superpowers        # respects ^6.3.0 → lands on 6.4.2
superpowers: 6.3.0 -> 6.4.2

$ skpkg update superpowers --latest   # rewrites the range to ^7.0.2
```

A scoped update **pins everything else**: other packs stay on their locked
version instead of drifting along. Packs whose resolved commit and skill set
are unchanged are not reinstalled at all — so `update` is cheap and
`skpkg.lock` diffs stay small.

## Security model

Skills are supply-chain artifacts. skpkg treats them that way:

- 🔐 **SHA256 content hash** per installed skill, recorded in the lockfile — `audit` fails on drift
- 📢 **Registry advisories** — `audit` reads `advisories.json` from the cached registry and exits non-zero on a match; no network needed
- ⚛️ **Atomic installs** — same-device staging + rename; no partial state ever
- 🛡️ **Unmanaged-directory protection** — nothing gets clobbered silently
- ⚠️ **Executable warnings** — packs shipping `scripts/` or sensitive files get flagged at install
- 📄 **Skills are data** — skpkg never executes pack content

## Registry

The default catalog lives in its own repo:
[`limjonathan/skpkg-registry`](https://github.com/limjonathan/skpkg-registry).

Entries are plain JSON — empty `versions[]` means skpkg discovers semver tags
from the source repo itself:

```json
{
  "name": "superpowers",
  "description": "Agentic skills framework by Jesse Vincent",
  "source": "https://github.com/obra/superpowers.git",
  "tags": ["methodology"],
  "versions": []
}
```

**Publish your pack:** fork the registry → add `packs/<name>.json` → open a PR.
CI validates the schema. Override locations with `SKPKG_REGISTRY_DIR`
(local) or `SKPKG_REGISTRY` (custom remote).

## Development

```bash
git clone https://github.com/limjonathan/skpkg && cd skpkg
npm install
npm test               # vitest — 96 tests, real fixture git repos
npm run test:coverage  # 80% gate enforced
npm run typecheck
npm run build && node dist/bin.js --help
```

<details>
<summary><strong>Project layout</strong></summary>

```
src/
├── cli.ts                # commander wiring only
├── commands/             # one file per command
├── core/
│   ├── manifest.ts       # skpkg.json schema (zod)
│   ├── lockfile.ts       # skpkg.lock schema (zod)
│   ├── pack.ts           # pack discovery (manifest or SKILL.md scan)
│   ├── skillmd.ts        # frontmatter parser
│   ├── project.ts        # orchestration (add / install / resolve tree)
│   ├── upgrade.ts        # outdated + update
│   ├── versions.ts       # version discovery (curated or git tags)
│   ├── conflicts.ts      # duplicate detection + override application
│   ├── installer.ts      # atomic install, hashing, unmanaged guard
│   ├── agents.ts         # target table + detection
│   ├── audit.ts          # integrity findings
│   └── remove.ts         # removal planning
├── sources/git.ts        # clone/fetch/tag/SHA layer
└── registry/client.ts    # catalog loading + search
test/{unit,integration}/  # incl. E2E vs real fixture git repos
```

</details>

## License

[MIT](LICENSE) © skpkg contributors

<div align="center">

**⭐ Star the repo if skpkg tamed your skill sprawl**

</div>
