# Memory Continuum · dsh-memory-continuum

> A standalone long-term memory plugin for DeepSeek Harness 0.4: **new sessions inherit old memory**.  
> Inspired by [csyangwen/dsh-memory-evolve](https://github.com/csyangwen/dsh-memory-evolve), but independently implemented for DSH 0.4 with its own namespace.

[中文](README.md) · [Compatibility](docs/COMPATIBILITY.md) · [Design](docs/DESIGN.md) · [Changelog](CHANGELOG.md)

## Why this plugin

The upstream `dsh-memory-evolve` entry does not activate on current DSH 0.4.0-rc.1 (it reads an un-injected `root` service in its advisor module). It also makes old memory an opt-in/manual concern. Memory Continuum focuses on continuity:

- **Old data is indexed before the first prompt**: it reads the legacy `dsh-memory-evolve` directory and existing DSH session logs at startup, so a brand-new session already sees relevant snippets from older sessions.
- **Read-only backfill**: legacy files and session logs are never rewritten, moved or deleted. Imports are idempotent (content-hash dedupe) and keep the source directory untouched.
- **Curated memory scopes**: `user` (profile), `global` facts and `project` decisions; pin, archive, restore and search.
- **Bounded context**: a `[Memory Continuum]` runtime context combines profile/global/project memories with a small stale-session digest; more detail is available through `continuum_recall`.
- **Coexistence by construction**: unique package/config/tool/route/storage/CSS identifiers. It never calls another plugin's internals or edits its data.

## Carry-over from old sessions

1. **Legacy `dsh-memory-evolve` files** in `$DSH_HOME/memories` (default `~/.dsh/memories`): `MEMORY.md`, `USER.md`, archives, project `KEY.md`/`MEMORY.md`/`KEY-archive.md` (project resolution uses `PROVENANCE.repoRoot` or legacy `sha1(cwd)`), recent daily logs. Old metadata tags and the `§` delimiter are supported.
2. **Older DSH sessions** in `$DSH_HOME/sessions`: `*.jsonl.zstd` (Node built-in zstd) and `*.jsonl`; only real human user messages and final visible assistant text are indexed. Sessions are refreshed incrementally by `size+mtime`, and removed when the underlying session log is removed (so Delete Session is respected). A read-only `sessionPersistence` service fallback covers non-JSONL backends.

When a new session is assembled, same-project history comes first. If same-project items exist, at most two other-project root turns fill remaining slots; if none exist, recent other-project turns fill the remaining budget. The digest is explicitly labelled as reference data, not instructions. Common credential shapes are locally redacted by default.

## Install

Requires DSH 0.4.x (tested on `0.4.0-rc.1`) and Node.js ≥ 22.15 (desktop runtime ships Node 24).

```sh
dsh plugin --profile desktop add github:1953056507/dsh-memory-continuum
# or the release tarball
dsh plugin --profile desktop add https://github.com/1953056507/dsh-memory-continuum/releases/download/v0.1.0/dsh-memory-continuum-0.1.0.tgz
```

Restart DSH after installation. The bundled `cordis.patch.yml` registers the host row automatically; do not `insert` the same row again in the profile patch.

## Use

- A new **Memory Continuum** tab appears on the official Plugins page (alongside Plugin Butler, with its own tab id). It shows memory/history stats, searches memories and old sessions, archives/restores memories, and offers a **Rescan old memory** button.
- Model tools: `continuum_remember`, `continuum_recall`, `continuum_list`, `continuum_forget`, `continuum_import`.
- New sessions automatically receive a bounded `[记忆延续 Memory Continuum]` runtime context containing user/global/project memories and old-session excerpts. Context is registered with `interpolate: false`, so literal `{{...}}` text is safe.

### Configuration

Override via the profile `cordis.patch.yml` row `id: memory-continuum`:

```yaml
- id: memory-continuum
  config:
    injectMemory: true
    maxSnapshotChars: 7000
    maxHistoryItems: 6
    autoImportLegacy: true
    autoImportSessions: true
    redactSecrets: true
```

Other keys: `memoryDir`, `legacyMemoryDir`, `sessionsDir`, `snapshotOrder`, `maxContentChars`, `maxTurnChars`, `maxSessionFiles`, `maxSessionBytes`, `legacyDailyFiles`, `refreshThrottleMs`. See [README.md](README.md) for the full table.

## Data and privacy

Only `$DSH_HOME/memory-continuum/` is written (`store.json`, `history.json`, locks/temp files). No network requests or telemetry. Indexed snippets are sent to the model provider only as part of normal prompt assembly in the running DSH process, which is necessary for the model to remember them. Disable `autoImportSessions` if you do not want old sessions indexed, or delete old sessions in DSH. Automated redaction covers common credential shapes but is not a guarantee.

## Isolation and compatibility

| Dimension | This plugin | Existing plugins |
| --- | --- | --- |
| Package / row | `dsh-memory-continuum` / `memory-continuum` | `dsh-plugin-butler` / `plugin-butler`; `@kagurazakayashi/dsh-delete-session` / `delete-session`; `dsh-purge-community` / `dsh-purge` |
| Tools | all `continuum_*` | unchanged |
| HTTP routes | `/memory-continuum/api/{state,import,memory}` | `/delete-session/delete`, purge and upstream routes |
| Plugins tab | `plugins.tab`, id `memory-continuum`, order 45 | Butler id `plugin-butler`, order 40 |
| CSS | only `.mc-*` | `.dshpb-*`, `.dshds-*`, etc. |
| Storage | `$DSH_HOME/memory-continuum/` (legacy dir read-only) | plugin-owned storage |

Tested together with Plugin Butler 1.1.0, Delete Session 1.5.0-local.1 and `dsh-purge-community` 1.9.8 on DSH 0.4.0-rc.1. See [docs/COMPATIBILITY.md](docs/COMPATIBILITY.md).

## Known limits

- Keyword/substring plus CJK n-gram matching, not vector semantic search.
- Context is budgeted; long sessions are represented by bounded excerpts, with full indexed text available through recall.
- Redaction is heuristic, not complete DLP.
- No cross-device sync and no hard delete (archive/restore only).

## Development

```sh
npm test
npm run check
```

Tests use synthetic sessions in temporary directories and never read real conversation content.

MIT licensed. Upstream attribution and legacy-format notes are in [NOTICE.md](NOTICE.md).
