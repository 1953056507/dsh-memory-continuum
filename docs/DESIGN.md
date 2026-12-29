# Design

## Goals

1. **Continuity**: a fresh session must see old curated memories and relevant old conversation context without the user re-explaining or clicking import first.
2. **Non-destructive backfill**: old `dsh-memory-evolve` files and old DSH session logs are read-only sources.
3. **Isolation**: the plugin owns every identifier it introduces and depends only on public DSH seams.
4. **Bounded prompt cost**: injection is deterministic, character-budgeted, marked as non-instruction data, and never interpolates user text as prompt template variables.

## Host wiring

`lib/index.js` exports `name = 'memory-continuum'` and `inject = ['tools', 'systemPrompt']`.

- `systemPrompt.context({ name: 'memory-continuum:snapshot', interpolate: false, order, text })` — synchronous snapshot; refreshes history index with a throttle before rendering.
- `tools.register` for five `continuum_*` tools, each with `host: 'independent'` and an explicit output schema.
- optional `ctx.inject(['webServer'])` registers three exact routes under `/memory-continuum/api/`.
- optional `ctx.inject(['sessionPersistence'])` attaches a read-only service fallback and schedules a background catch-up.

All resources are registered through `ctx.effect` and removed on dispose. Headless profiles without `webServer` still get memory tools and context injection.

`cordis.patch.yml` adds exactly one row:

```yaml
- insert:
    - id: memory-continuum
      name: dsh-memory-continuum
```

## Engine

`MemoryContinuumEngine` (`lib/engine.js`) owns two stores:

- `MemoryStore` (`store.json`): curated memories.
- `HistoryIndex` (`history.json`): old-session turns and file signatures.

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

## HTTP surface

`lib/api.js` registers three exact routes:

- `GET /memory-continuum/api/state?query=&scope=&archived=0|1`
- `POST /memory-continuum/api/import` `{legacy?,sessions?,force?}`
- `POST /memory-continuum/api/memory` `{id, action: "archive"|"restore"}`

Handlers validate methods and JSON bodies, enforce a 64 KiB body limit, use `Cache-Control: no-store` and `X-Content-Type-Options: nosniff`, and never include stack traces in responses. DSH's existing web admission is the outer access boundary; the plugin adds no CORS allowance.

## Browser half

`client.js` is a dependency-free CommonJS factory registered through `window.__ModuleLoader__.load({ id: 'dsh-memory-continuum', factory })`. It requires only `react` from the DSH module table, registers `zh`/`en` dictionaries and mounts one tab via `ctx.slots.inject('plugins.tab', …)` with id `memory-continuum` and order 45. Its CSS is injected once under `style[data-plugin-css="dsh-memory-continuum/ui.css"]`, with every selector scoped under `.mc-*`. There are no globals, no remote-service calls, and no modifications to other plugins' DOM.
