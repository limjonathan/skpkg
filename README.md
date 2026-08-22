# skpkg

**Package manager for AI agent skill packs.**

`npm`-style workflows for [Agent Skills](https://agentskills.io/) (`SKILL.md`)
across Claude Code, opencode, Codex, Cursor — and anything that reads
`~/.agents/skills`. Git-native registry: **no server, no accounts, no infra.**

```bash
npx skpkg init                      # detect your agents, create skpkg.json
npx skpkg add superpowers           # install a whole pack of skills
npx skpkg audit                     # verify nothing was tampered with
```

## Why

Skill packs are exploding — but they're scattered git repos with no versioning,
no dependency resolution when two packs ship conflicting skills, no update story,
and no way to keep five different agents' skill directories in sync.

skpkg fixes all four:

| Problem | Fix |
|---|---|
| No versioning | semver ranges over git tags; exact commit pinned in `skpkg.lock` |
| Conflicting packs | duplicate skill names hard-error at resolve time; resolve via explicit `overrides`, recorded in the lockfile |
| No update story | `add` re-resolves; `audit` flags drift/deprecation; `install` reproduces exactly |
| Fragmented agents | one lockfile drives every agent target dir |

## Concepts

- **Pack** — a git repo containing ≥1 skill directories (dirs with `SKILL.md`),
  optionally described by `skpkg.pack.json`
- **Registry** — *this* is just a git repo of JSON index entries
  ([see skpkg-registry](#registry)). Contribution = pull request.
- **Manifest** — `skpkg.json`: which agents you target, which packs you depend on
- **Lockfile** — `skpkg.lock`: resolved refs, commit SHAs, per-skill SHA256,
  install targets, conflict resolutions. Commit both files.

## CLI

```
skpkg init [--agents claude-code,opencode,...]   # scaffold manifest (auto-detects agents)
skpkg add <name>[@range] | <git-url>             # resolve → conflict-check → install → lock
skpkg install                                    # reproduce exactly what the lockfile pins
skpkg remove <pack>                              # drop pack + its exclusively-owned skills
skpkg list [--json]                              # locked packs + skills
skpkg search <query>                             # search the registry index
skpkg info <pack>                                # exact entry details
skpkg doctor                                     # inspect agent targets & project health
skpkg audit                                      # advisories + integrity check (CI-friendly exit codes)
```

Exit codes: `0` ok · `1` user error / audit findings · `2` infra error (network, git).

## Conflict resolution

Two packs shipping a skill with the same name is an **error**, not silent
last-write-wins:

```
error: skill conflicts detected:
  "tdd" provided by: pack-a, pack-b
    fix: skpkg.json overrides -> { "tdd": { "exclude": ["pack-a"] } }
```

Declare the winner once in `skpkg.json`; the resolution is recorded in
`skpkg.lock` so every future `install` stays deterministic. skpkg also refuses
to touch directories it didn't install (**unmanaged directory protection**) —
your hand-cloned skills are never clobbered.

## Agent targets

| Agent | Global dir |
|---|---|
| `claude-code` | `~/.claude/skills` |
| `opencode` | `~/.opencode/skills` |
| `codex` | `~/.codex/skills` |
| `cursor` | `~/.cursor/skills` |
| `shared` | `~/.agents/skills` |

All paths overridable via env or config because conventions drift.
Project-scoped installs write to `.<agent>/skills` under the manifest root.

## Security model

Skills are supply-chain artifacts. skpkg treats them accordingly:

- SHA256 content hash per installed skill, recorded in the lockfile;
  `audit` fails on drift
- atomic installs via same-device staging + rename — no partial state
- refuses unmanaged-directory overwrites without explicit adoption
- warns when packs ship executable `scripts/` or sensitive-looking files
- skills are **data**: skpkg never executes pack content

## Registry

The default catalog lives in its own git repo (override with
`SKPKG_REGISTRY_DIR` for local dev or `SKPKG_REGISTRY` for a custom remote).
Entries look like:

```json
{
  "name": "superpowers",
  "description": "Agentic skills framework by Jesse Vincent",
  "source": "https://github.com/obra/superpowers.git",
  "tags": ["methodology"],
  "versions": []
}
```

Empty `versions[]` = skpkg discovers semver tags from the source repo itself.
To publish your pack: fork the registry, add `packs/<name>.json`, open a PR.

## Development

```bash
npm install
npm test               # vitest, 80% coverage gate
npm run test:coverage
npm run typecheck      # tsc --noEmit
npm run build          # dist/cli.js
node dist/cli.js --help
```

Layout: `src/core/` (manifest, lockfile, resolver, conflicts, installer),
`src/sources/git.ts`, `src/registry/client.ts`, `src/commands/`,
`src/cli.ts`. Tests: unit + integration against real fixture git repos.

## License

MIT
