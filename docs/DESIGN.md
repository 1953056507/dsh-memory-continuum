# Design

## Goals

1. **Continuity**: a fresh session must see old curated memories and relevant old conversation context without the user re-explaining or clicking import first.
2. **Non-destructive backfill**: old `dsh-memory-evolve` files and old DSH session logs are read-only sources.
3. **Isolation**: the plugin owns every identifier it introduces and depends only on public DSH seams.
4. **Bounded prompt cost**: injection is deterministic, character-budgeted, marked as non-instruction data, and never interpolates user text as prompt template variables.
5. **Portable continuity without full sync**: a manually configured, on-demand cloud pack carries selected memories and compact project recaps so a new device recognizes a cloned project without copying the whole DSH home.
6. **Cheap, conservative memory capture**: explicit memory cues in user turns become long-term memories without extra model calls; ambiguous task chatter is left in old-session backfill only.

## Host wiring

`lib/index.js` exports `name = 'memory-continuum'` and `inject = ['tools', 'systemPrompt']`.

- `systemPrompt.context({ name: 'memory-continuum:snapshot', interpolate: false, order, text })` — synchronous snapshot; refreshes history index with a throttle before rendering.
- `tools.register` for five `continuum_*` tools, each with `host: 'independent'` and an explicit output schema.
- optional `ctx.inject(['webServer'])` registers five exact routes under `/memory-continuum/api/`.
- optional `ctx.inject(['sessionPersistence'])` attaches a read-only service fallback and schedules a background catch-up.
- optional startup sync runs a background **pull only** when stored sync settings enable it.

All resources are registered through `ctx.effect` and removed on dispose. Headless profiles without `webServer` still get memory tools and context injection.

`cordis.patch.yml` adds exactly one row:

```yaml
- insert:
    - id: memory-continuum
      name: dsh-memory-continuum
```

## Engine

`MemoryContinuumEngine` (`lib/engine.js`) owns two stores plus a cached project-identity resolver (`lib/project-identity.js`):

- `MemoryStore` (`store.json`): curated memories.
- `HistoryIndex` (`history.json`): old-session turns and file signatures.
- Sync settings and last-sync result live in `store.json`'s `meta` (`syncSettings`, `syncLast`, `syncDeviceId`).
- `lib/extract.js` contains the deterministic cue extractor; `meta.autoExtract` records the latest scan summary.

`initializeSync()` performs, in order:

1. incremental disk scan of `$DSH_HOME/sessions`;
2. read-only legacy scan/import of `$DSH_HOME/memories` with project paths known from step 1 and `process.cwd()`.

Both run before the snapshot provider is registered, so the first prompt assembly of a newly started DSH process already includes old memory. Scans are also retried incrementally before later snapshots (throttled to 1 s by default), which covers sessions completed while the process stays alive.

## Curated memory store

`store.json` schema:

```json
{
  "version": 1,
  "updatedAt": "ISO-8601",
  "memories": [{
    "id": "mc-<10 hex>",
    "scope": "user|global|project",
    "kind": "preference|fact|decision|note|log",
    "content": "text",
    "projectPath": "normalized absolute path or null",
    "legacyProjectId": "legacy dir id or null",
    "createdAt": "ISO-8601",
    "updatedAt": "ISO-8601",
    "archived": false,
    "pinned": false,
    "source": { "type": "tool|legacy-memory|legacy-log", "file": "optional relative source" },
    "hash": "sha256(scope + NUL + normalized project + NUL + normalized content)"
  }],
  "meta": {}
}
```

- Exact dedupe by hash; re-adding an archived memory reactivates it for tool writes, while legacy import never reactivates archived entries.
- Mutations use a short cross-process lock plus write-to-temp + atomic rename.
- Corrupt JSON is never overwritten in place: the bad file is renamed to `store.json.corrupt-<timestamp>` and a fresh store starts.
- Windows paths are normalized to lower-case forward-slash form for scope matching, while raw paths remain untouched for legacy hash computation.
- Writes are treated as untrusted text: local redaction for common credential shapes, control of content length, and no execution/interpolation.

## Legacy import

`lib/legacy.js` reads:

- root `MEMORY.md`, `USER.md`, and their archives;
- `projects/<id>/{KEY.md,KEY-archive.md,MEMORY.md}`;
- the newest `daily/YYYY-MM-DD.md` files (default 30).

Project path resolution order:

1. `PROVENANCE.repoRoot` / `cwd` / `projectPath` (if present);
2. legacy `projectHash(rawCwd) = sha1(rawCwd).slice(0, 12)` compared with cwds known from the history index and current cwd;
3. otherwise the entry is still imported with `projectPath: null` and `legacyProjectId`, searchable via recall but not auto-injected.

Entry parsing strips only known metadata prefixes (`[id:…]`, date/time, `[git …]`, `[branch:…]`, `[dsh-only]`, `[summary:…]`) and, for daily entries, one project label after the time; the body remains user-authored text.

Legacy project logs and daily logs become `kind: 'log'`: they are retained and searchable but excluded from the default snapshot to keep prompt cost predictable.

## Session history index

`lib/history.js` reads DSH session logs:

- File scan is recursive up to depth 6, selecting `*.jsonl` and `*.jsonl.zstd`.
- zstd uses Node's built-in `zlib.zstdDecompressSync` when present.
- A record is a session if the first line is `{ type: 'session', … }`; remaining records are events. Service events may omit the header, in which case the snapshot header is passed separately.
- Only `user/message` events with `data.source.kind === 'user'` are user turns. `extractTextParts` keeps `{type:'text'}` parts only.
- For each `data.turn`, all human user messages are joined; the **last** assistant text message in that turn is kept. Tool calls, tool results, runtime context, skill catalogs, relayed agent messages, and tool notices are excluded.
- Titles come from `session/title`; fallback is the first line of the first user message or a short session id.
- File signatures (`size:mtimeMs`) let subsequent syncs skip unchanged files. Removing a file removes its session from the disk-sourced index. A missing sessions directory is treated as unavailable, not as all sessions deleted.
- Every indexed turn is truncated and redacted under the same rules as curated memories.

Service sync (`sessionPersistence.list()` + `open(id, 'read')` + `handle.read()` + `close()`) is read-only and skips sessions already indexed from disk. It reconciles removed service-sourced sessions on every pass.

## Retrieval and injection

`scoreText` combines exact substring hits with query tokens and CJK 2/3-grams. `HistoryIndex.search` ranks hits by score, project affinity, root-vs-subagent, date and update time.

`HistoryIndex.digest` picks:

1. up to two latest turns from same-project sessions (root and subagent), newest first;
2. if same-project items exist, at most two recent root-session turns from other projects fill remaining slots; if no same-project items exist, other-project root turns fill up to `maxHistoryItems`;
3. the result is capped by `maxHistoryItems`.

`renderSnapshot` sections in order: user profile, global memory, current project memory, old-session digest, footer. Per-item text is capped at 900 characters; preamble, curated blocks, history block and footer are budgeted against `maxSnapshotChars` (minimum 1500). If the final string still exceeds budget, it is truncated as a last resort. `interpolate: false` keeps literal braces and any prompt-like text inert.

## Auto extraction

`extractMemoryCandidates(session, { maxPerSession })` is a pure function over an indexed root session's user turns:

1. fenced code blocks are removed; lines/sentences are split at Chinese sentence punctuation and English sentence boundaries (period + whitespace + capital) without splitting URLs/dotted identifiers;
2. explicit cues are matched: `记住/记一下/记着/别忘了/remember that`, bounded `以后…都/不要/…` / `今后…`, `每次…`, `回答时…`, `统一/默认用…`, explicit first-person preferences (`我喜欢/习惯/偏好`), `我的…是`, English `I prefer/always use/never…` and English memory prefixes;
3. a standalone cue line followed by up to four bullet/continuation lines promotes those lines (e.g. `记住：\n- 每次修改后先跑测试`);
4. candidates are rejected if they are questions, contain requester task prefixes (`帮我/你先/请看/internal/URL/absolute path`), query phrases (`能不能/可不可以/如何`), secrets or redaction markers, length outside 6–400, small talk, or `以后再说/以后吧`;
5. a candidate with project markers (`这个项目/本项目/这个仓库/当前项目/this project/this repo`) and a known project path becomes `{scope:'project', kind:'decision', projectPath, projectKey}`; all other cues become `{scope:'user', kind:'preference'}`;
6. cleaned text removes the memory wrapper (`记住：`/`Remember that`) but keeps the user's own wording, so nothing is invented;
7. per-session cap 6, per-content dedupe, createdAt from the source turn's timestamp, source `{type:'auto-extract', sessionId, turn}`.

`MemoryContinuumEngine.extractMemoriesFromHistory()` iterates sessions newest-first, skips subagents, compares candidate hashes against every stored memory hash (including archived ones), adds fresh candidates through `MemoryStore.addMany()` with `reactivate:false`, and records `meta.autoExtract`. Therefore repeated calls are no-ops, and archiving an auto memory prevents resurrection.

Lifecycle:

- `initializeSync()` runs extraction after session scanning, legacy import and project-key hydration when `autoExtractMemories` is true (default);
- `ensureFresh()` runs extraction after incremental disk scans that parsed/removed sessions;
- `syncFromService()` triggers extraction when service catch-up parsed sessions;
- `importAll()` exposes the summary under `sessions.extraction` and includes the added count in its message;
- the UI button / `POST /api/extract` calls the same method regardless of the auto flag, giving a manual retry.

There is intentionally **no LLM summarization** in this path: no extra provider calls/tokens, deterministic results, and 0 new entries is a valid outcome for task-only chats. The extractor is conservative by design; richer semantic consolidation would be a separate opt-in feature.

## Project identity

Curated records of `scope: 'project'` carry both `projectPath` and `projectKey`. `createProjectIdentityResolver()` asks `git -C <path> config --get remote.origin.url` (falling back to the first configured remote) with a short timeout and normalizes it with `normalizeGitRemoteUrl()`:

- `https://user:pass@host/owner/repo.git`, `git@host:owner/repo.git`, and `ssh://git@host[:port]/owner/repo.git` become one `host[/port]/owner/repo` value;
- the key is `git:<normalized>`; without a usable remote it is `path:<normalized absolute path>`;
- local file/Windows paths are deliberately not treated as portable Git identity;
- resolution results are cached per path; non-existent paths skip Git entirely.

Legacy data imported from `dsh-memory-evolve` and sessions parsed from disk get the resolved key through `projectKeyFor`. Pre-upgrade records are backfilled once by `hydrateProjectKeys()` (hashes are recomputed). Snapshot filtering, `recall`, `list`, and history digest use `isSameProjectRecord()`: matching keys win, normalized path equality remains the fallback. So two clones with the same remote match even at different local directories, and local-only projects still work by path.

## Cloud sync pack

`lib/sync.js` defines a compact envelope:

```json
{
  "format": "dsh-memory-continuum-sync",
  "version": 1,
  "generatedAt": "ISO-8601",
  "generatedBy": "mcdev-xxxxxxxx",
  "tracks": { "user": true, "global": true, "projects": true, "projectHistory": true, "logs": false },
  "counts": { "memories": 3, "sessions": 2, "turns": 3 },
  "memories": [{ "id": "mc-…", "scope": "project", "kind": "decision", "content": "…", "projectPath": "…", "projectKey": "git:host/owner/repo", "createdAt": "…", "updatedAt": "…", "archived": false, "pinned": false }],
  "sessions": [{ "id": "session-…", "title": "…", "projectPath": "…", "projectKey": "git:…", "origin": "root", "turns": [{ "at": "…", "user": "…", "assistant": "…" }] }]
}
```

- **No full export**: sessions come from `HistoryIndex.sessionsForSync()` — root sessions only, newest first, capped per project by `syncMaxSessionsPerProject` (6), `syncMaxTurnsPerProject` (12), and `syncMaxTurnChars` (1200). Tool calls, runtime context, subagent sessions, attachments, workspace files and raw session files are never included.
- **Deterministic**: memories/sessions are sorted by id; `packsEquivalent()` ignores `generatedAt`/`generatedBy`, so repeated syncs do not create commits when content is unchanged.
- **Track filtering and carry-through**: local enabled tracks are exported. Disabled tracks already present in the remote pack are carried through untouched, so a device that only wants project memory never erases another device's user/global/log data.
- **Merge**: `MemoryStore.mergeSyncedMemories()` merges by id or content hash with last-write-wins on `updatedAt` (archive/pin state included); synced records get source `sync`. `HistoryIndex.importSyncedSessions()` stores remote recaps with source `sync`; disk/service sessions always win on an id collision. Repeated pull is idempotent.
- **Limits**: pack file ≤ 25 MiB, ≤ 20,000 memories, ≤ 2,000 sessions; import sanitizes/truncates turn text and redacts credentials again.

## Sync providers

**Cloud folder (`syncProvider: directory`)**:

1. create the configured directory if needed;
2. read `<syncDirectory>/<syncFile>` if present (invalid JSON or wrong format aborts before any overwrite);
3. merge enabled tracks into local storage;
4. for `mode: sync`, build the merged pack and atomically write it only if content changed. `mode: pull` never writes.

**Git (`syncProvider: git`)**:

1. `git ls-remote --exit-code --heads <remote> refs/heads/<branch>` classifies remote as existing branch, missing branch (exit 2), or error;
2. missing branch: create/reset the dedicated cache `$DSH_HOME/memory-continuum/sync-git/`, `git init`, add `origin`, point HEAD at the branch, so the first sync can create an initial commit/root branch;
3. existing branch: init cache if needed, set origin, `fetch --no-tags origin refs/heads/<branch>`, checkout `-B <branch> FETCH_HEAD` (clean dedicated worktree on conflict), `reset --hard FETCH_HEAD`;
4. read `syncFile` from the cache (if present); merge enabled tracks locally;
5. for `mode: sync`, write the rebuilt pack, stage `syncFile`, commit with fixed local author/committer `-c` flags if staged diff exists, then `git push --set-upstream origin HEAD:refs/heads/<branch>`;
6. on non-fast-forward rejection, retry from fetch at most 3 attempts. Never force-push.

No token is stored. Git runs with `GIT_TERMINAL_PROMPT=0` and `GCM_INTERACTIVE=never` so an unauthenticated remote fails with a clear message instead of hanging; error text has the remote URL replaced and credential-shaped content redacted. Local defaults (write cache, pack size, timeout 60 s) keep the user's project repository untouched.

`syncNow()` is single-flight per engine instance. Failures are recorded in `meta.syncLast` (`ok:false` + message) and surface in the tab; `syncOnStart` only schedules `mode:'pull'` (background, read-only), never a push.

## Settings

Defaults come from plugin config (`syncProvider: 'off'` etc.). Settings saved from the tab are stored in `store.json` meta `syncSettings` and override the sync subset of config on reads. `mergeSyncSettings()` validates provider, branch (`safe Git ref` character set, no leading `-`/`..`), relative sync file path (no absolute/`..`), booleans, and clamps numeric caps. `syncProvider: 'off'` plus empty target yields `configured:false`; UI sync buttons are disabled until a provider and target exist.

## HTTP surface

`lib/api.js` registers six exact routes:

- `GET /memory-continuum/api/state?query=&scope=&archived=0|1`
- `POST /memory-continuum/api/import` `{legacy?,sessions?,force?}`
- `POST /memory-continuum/api/memory` `{id, action: "archive"|"restore"}`
- `POST /memory-continuum/api/extract` — run extraction and return `{ok, message, extraction, stats}`
- `POST /memory-continuum/api/sync/config` `{provider?, directory?, remote?, branch?, user?, global?, projects?, projectHistory?, logs?, onStart?}`
- `POST /memory-continuum/api/sync` `{mode: "pull"|"sync"}`

Handlers validate methods and JSON bodies, enforce a 64 KiB body limit, use `Cache-Control: no-store` and `X-Content-Type-Options: nosniff`, and never include stack traces in responses. DSH's existing web admission is the outer access boundary; the plugin adds no CORS allowance.

## Browser half

`client.js` is a dependency-free CommonJS factory registered through `window.__ModuleLoader__.load({ id: 'dsh-memory-continuum', factory })`. It requires only `react` from the DSH module table, registers `zh`/`en` dictionaries and mounts one tab via `ctx.slots.inject('plugins.tab', …)` with id `memory-continuum` and order 45. Its CSS is injected once under `style[data-plugin-css="dsh-memory-continuum/ui.css"]`, with every selector scoped under `.mc-*`. The tab renders the sync card (provider, target fields, track checkboxes, startup-pull, save/pull/sync buttons, last-sync status) and calls only the package's own routes using same-origin fetch. There are no globals, no `remote.pluginManager` calls, and no modifications to other plugins' DOM.
