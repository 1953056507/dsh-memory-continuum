# Memory Continuum · dsh-memory-continuum

> A standalone long-term memory plugin for DeepSeek Harness 0.4: **new sessions inherit old memory, new devices pick up old projects**.  
> Inspired by [csyangwen/dsh-memory-evolve](https://github.com/csyangwen/dsh-memory-evolve), but independently implemented for DSH 0.4 with its own namespace.

[中文](README.md) · [Compatibility](docs/COMPATIBILITY.md) · [Design](docs/DESIGN.md) · [Changelog](CHANGELOG.md)

## Why this plugin

The upstream `dsh-memory-evolve` entry does not activate on current DSH 0.4.0-rc.1 (it reads an un-injected `root` service in its advisor module). It also makes old memory an opt-in/manual concern. Memory Continuum focuses on continuity:

- **Old data is indexed before the first prompt**: it reads the legacy `dsh-memory-evolve` directory and existing DSH session logs at startup, so a brand-new session already sees relevant snippets from older sessions.
- **Read-only backfill**: legacy files and session logs are never rewritten, moved or deleted. Imports are idempotent (content-hash dedupe) and keep the source directory untouched.
- **Curated memory scopes**: `user` (profile), `global` facts and `project` decisions; pin, archive, restore and search.
- **Automatic long-term memory extraction**: on startup/incremental scans (or via the **Extract memories** button), conservative local rules lift explicit cues from user turns ("记住…", "以后都…", "每次…", "I prefer…", "Remember that…") into user-profile or project memories—no extra LLM calls or token cost.
- **Bounded context**: a `[Memory Continuum]` runtime context combines profile/global/project memories with a small stale-session digest; more detail is available through `continuum_recall`.
- **Optional compact cloud sync**: on demand, sync user/global/project memories and a small project recap to a private Git repo or cloud-drive folder. On a new device, pull once (or enable startup pull) and a cloned project with the same Git remote matches its memories even at a different local path—saving the tokens needed to re-explain the project.
- **Coexistence by construction**: unique package/config/tool/route/storage/CSS identifiers. It never calls another plugin's internals or edits its data.

## Carry-over from old sessions

1. **Legacy `dsh-memory-evolve` files** in `$DSH_HOME/memories` (default `~/.dsh/memories`): `MEMORY.md`, `USER.md`, archives, project `KEY.md`/`MEMORY.md`/`KEY-archive.md` (project resolution uses `PROVENANCE.repoRoot` or legacy `sha1(cwd)`), recent daily logs. Old metadata tags and the `§` delimiter are supported.
2. **Older DSH sessions** in `$DSH_HOME/sessions`: `*.jsonl.zstd` (Node built-in zstd) and `*.jsonl`; only real human user messages and final visible assistant text are indexed. Sessions are refreshed incrementally by `size+mtime`, and removed when the underlying session log is removed (so Delete Session is respected). A read-only `sessionPersistence` service fallback covers non-JSONL backends.

When a new session is assembled, same-project history comes first. If same-project items exist, at most two other-project root turns fill remaining slots; if none exist, recent other-project turns fill the remaining budget. The digest is explicitly labelled as reference data, not instructions. Common credential shapes are locally redacted by default.

## User profile and automatic extraction

The **user profile** (`scope=user`) holds durable, cross-project facts and preferences about you: how you want answers ("结论先行"), preferred tools ("以后都用 pnpm"), language, role, habits. It differs from `global` facts (machine/environment knowledge) and `project` memories (only injected in the matching Git remote/path project).

How automatic extraction works:

- **When**: after sessions are indexed at startup, incrementally when a newly completed session is scanned, on **Rescan old memory**, and on demand via the **Extract memories** button (`POST /memory-continuum/api/extract`).
- **Sources**: only user turns in root sessions. Sentences with explicit memory cues are candidates; “记住：” followed by 1–4 bullet lines extracts those lines. Project markers such as “这个项目/本项目/this repo” plus a project path store the entry as `scope=project, kind=decision`; otherwise it becomes `scope=user, kind=preference`.
- **Safety/noise filters**: questions, code blocks, task requests starting with “帮我/你先/请看/internal/URL”, secrets/`[REDACTED]`, small talk, and “以后再说” are skipped. Per-session cap 6, total new cap 100; hash dedupe makes repeated runs idempotent and archived auto entries are never recreated.
- **Honest limit**: this is rule-based extraction, not an LLM summarizer. If old chats contain no explicit memory cues (most coding-task chatter does not), a run may add **0** entries—by design it does not invent memories. Say “记住…” in chat (AI uses `continuum_remember`) or import/sync curated memories to add more.
- Auto-extracted entries show source **Auto-extracted** in the tab, count toward long-term memory, are injected/synced like normal entries, and can be archived/restored.

## Cross-device cloud sync (configure once, run on demand)

Sync is off by default. Open the **Memory Continuum** tab → **Cross-device cloud sync** card and choose one of:

- **Cloud folder** (`syncProvider: directory`): point to the local folder managed by OneDrive/Dropbox/坚果云 etc. The plugin maintains `memory-sync.json` there; the cloud client moves it to other devices.
- **Private Git repository** (`syncProvider: git`): provide an HTTPS/SSH remote and branch. The plugin uses your existing Git credential manager/SSH setup, keeps a dedicated cache under `$DSH_HOME/memory-continuum/sync-git/`, and never touches your project repository. Pushes on non-fast-forward automatically re-fetch, merge, rebuild and retry up to 3 times; there is no force push.

Buttons and semantics:

- **Merge & sync to cloud** — fetch/merge first, then write a merged pack and push/commit if it changed.
- **Pull from cloud** — merge remote into local only.
- **Pull on startup** — once configured, a background read-only pull at DSH boot; pushes are never automatic.

Project identity uses the normalized Git remote (`https://host/owner/repo.git`, `git@host:owner/repo.git` and `ssh://...` resolve to the same key). Without a usable remote it falls back to the normalized absolute path. Project memories and project recaps therefore follow the repository across machines even when cloned into different directories.

Tracks (UI checkboxes / config keys): `syncUser` (user profile), `syncGlobal` (global facts), `syncProjects` (project memories), `syncProjectHistory` (compact project recaps, default on), and `syncLogs` (legacy logs, default off). Project recaps are capped per project (`syncMaxSessionsPerProject: 6`, `syncMaxTurnsPerProject: 12`, `syncMaxTurnChars: 1200`) and exclude subagent sessions, tool calls, full session files, attachments and workspace files. A device with tracks disabled still carries remote entries for those tracks through unchanged, so it never erases another device's data. The pack is unencrypted JSON: use a **private** repository/folder and enable only the tracks you want in the cloud.

## Install

Requires DSH 0.4.x (tested on `0.4.0-rc.1`) and Node.js ≥ 22.15 (desktop runtime ships Node 24).

```sh
dsh plugin --profile desktop add github:1953056507/dsh-memory-continuum
# or the release tarball
dsh plugin --profile desktop add https://github.com/1953056507/dsh-memory-continuum/releases/download/v0.2.0/dsh-memory-continuum-0.2.0.tgz
```

Restart DSH after installation. The bundled `cordis.patch.yml` registers the host row automatically; do not `insert` the same row again in the profile patch.

## Use

- A new **Memory Continuum** tab appears on the official Plugins page (alongside Plugin Butler, with its own tab id). It shows memory/history stats, searches memories and old sessions, archives/restores memories, offers **Extract memories** and **Rescan old memory**, and hosts the **Cross-device cloud sync** card with provider, tracks, startup-pull toggle, save/pull/sync buttons and last-sync status.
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
    autoExtractMemories: true
    autoExtractMaxPerSession: 6
    autoExtractMaxTotal: 100
    syncProvider: 'off'      # off | directory | git (or configure in the tab)
    syncOnStart: false
```

Other keys: `memoryDir`, `legacyMemoryDir`, `sessionsDir`, `snapshotOrder`, `maxContentChars`, `maxTurnChars`, `maxSessionFiles`, `maxSessionBytes`, `legacyDailyFiles`, `refreshThrottleMs`, `autoExtractMemories`, `autoExtractMaxPerSession`, `autoExtractMaxTotal`, plus sync keys `syncDirectory`, `syncRemote`, `syncBranch`, `syncFile`, `syncUser`, `syncGlobal`, `syncProjects`, `syncProjectHistory`, `syncLogs`, `syncOnStart`, `syncMaxSessionsPerProject`, `syncMaxTurnsPerProject`, `syncMaxTurnChars`, `syncGitTimeoutMs`. Settings saved in the tab live in `store.json` → `meta.syncSettings` and override profile defaults. See [README.md](README.md) for the full table.

## Data and privacy

Only `$DSH_HOME/memory-continuum/` is written (`store.json`, `history.json`, optional `sync-git/` cache, locks/temp files). With sync off there are no network requests and no telemetry. After you configure sync, the plugin reads/writes `memory-sync.json` only in your chosen Git remote or cloud folder. The pack is unencrypted JSON; use private targets and select tracks accordingly. Indexed snippets are sent to the model provider only as part of normal prompt assembly in the running DSH process. Disable `autoImportSessions` if you do not want old sessions indexed, or delete old sessions in DSH. Automated redaction covers common credential shapes but is not a guarantee.

## Isolation and compatibility

| Dimension | This plugin | Existing plugins |
| --- | --- | --- |
| Package / row | `dsh-memory-continuum` / `memory-continuum` | `dsh-plugin-butler` / `plugin-butler`; `@kagurazakayashi/dsh-delete-session` / `delete-session`; `dsh-purge-community` / `dsh-purge` |
| Tools | all `continuum_*` | unchanged |
| HTTP routes | `/memory-continuum/api/{state,import,extract,memory,sync,sync/config}` | `/delete-session/delete`, purge and upstream routes |
| Plugins tab | `plugins.tab`, id `memory-continuum`, order 45 | Butler id `plugin-butler`, order 40 |
| CSS | only `.mc-*` | `.dshpb-*`, `.dshds-*`, etc. |
| Storage | `$DSH_HOME/memory-continuum/` (legacy dir read-only; Git cache only in `sync-git/`) | plugin-owned storage |

Tested together with Plugin Butler 1.1.0, Delete Session 1.5.0-local.1 and `dsh-purge-community` 1.9.8 on DSH 0.4.0-rc.1. See [docs/COMPATIBILITY.md](docs/COMPATIBILITY.md).

## Known limits

- Keyword/substring plus CJK n-gram matching, not vector semantic search.
- Auto extraction is conservative and rule-based, not an LLM summarizer; it only lifts explicit user cues and may validly add 0 entries from task-only chats.
- Context is budgeted; long sessions are represented by bounded excerpts, with full indexed text available through recall.
- Redaction is heuristic, not complete DLP.
- Cloud sync is on demand, not real-time or a full-device backup; it does not sync full DSH data, attachments or source files. Folder mode uses last-writer-wins if two devices write simultaneously; Git mode retries ordinary non-fast-forward conflicts.
- Sync packs are not end-to-end encrypted; use private targets.
- No hard delete (archive/restore only).

## Development

```sh
npm test
npm run check
```

44 unit tests cover storage, legacy import, auto extraction, history parsing, snapshot budgets, tools, HTTP routes, project identity, directory/Git sync with simulated second devices, startup pull, redaction migrations, client registration and package wiring. Tests use synthetic sessions in temporary directories and never read real conversation content.

MIT licensed. Upstream attribution and legacy-format notes are in [NOTICE.md](NOTICE.md).
