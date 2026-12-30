# Compatibility record

## Target

- DeepSeek Harness `0.4.0-rc.1` (Windows desktop runtime)
- Plugin Node engine: `>=22.15.0` (runtime used for verification: Node `24.22.3`)
- DSH engine range: `>=0.4.0-rc.1 <0.5.0-0`
- Zero runtime npm dependencies

## Coexistence matrix

Verified together in an isolated `DSH_HOME` profile, with these plugins enabled at the same time:

| Plugin | Version | Package | Loader row id | Shared surface with Memory Continuum |
| --- | --- | --- | --- | --- |
| dsh-memory-continuum (new) | 0.2.0 | `dsh-memory-continuum` | `memory-continuum` | — |
| dsh-plugin-butler | 1.1.0 | `dsh-plugin-butler` | `plugin-butler` | `plugins.tab` slot only (different child id/order) |
| dsh-delete-session | 1.5.0-local.1 | `@kagurazakayashi/dsh-delete-session` | `delete-session` | none; deletion is reflected on the next history sync |
| dsh-purge-community | 1.9.8 | `dsh-purge-community` | `dsh-purge` | prompt/tool injection pipeline only |

Upstream `dsh-memory-evolve` 0.1.0 was **not** enabled in the joint profile: its apply fails on DSH 0.4.0-rc.1 at `lib/advisor/index.js` (`cannot get property "root" without inject`). The new plugin does not patch or depend on upstream code, and uses a different package, row id, data directory, tool names and routes. If a future upstream release is installed alongside, disable one of the two memory injectors to avoid duplicate context.

## Identifier isolation

| Surface | Memory Continuum | Existing plugins (unchanged) |
| --- | --- | --- |
| Bundle row | `memory-continuum` | `plugin-butler`, `delete-session`, `dsh-purge` |
| Package name | `dsh-memory-continuum` | `dsh-plugin-butler`, `@kagurazakayashi/dsh-delete-session`, `dsh-purge-community` |
| Tools | `continuum_remember`, `continuum_recall`, `continuum_list`, `continuum_forget`, `continuum_import` | original tool names (e.g. `memory`, `dtodo`, `de_*`) are untouched |
| HTTP | `/memory-continuum/api/state`, `/import`, `/extract`, `/memory`, `/sync`, `/sync/config` | `/delete-session/delete`, `/memory-evolve/api/*`, purge routes |
| Plugins tab | `plugins.tab` id `memory-continuum`, order 45 | Butler id `plugin-butler`, order 40 |
| CSS | `.mc-root` / `.mc-*` only | `.dshpb-*`, `.dshds-*`, etc. |
| Storage | `$DSH_HOME/memory-continuum/{store.json,history.json,sync-git/}` (Git cache optional) | plugin-owned; legacy dir read-only; external sync only touches user-configured pack in chosen cloud target/repo |

## Behavior checks

Unit tests (`npm test`) cover:

- old legacy memory import across all supported tracks, path resolution via `PROVENANCE` and legacy hash, archives/logs, read-only hash tree equality, idempotence;
- old-session backfill from compressed `.jsonl.zstd` and plain `.jsonl`, turn pairing, human-only filtering, titles/project paths, incremental size+mtime refresh, file removal reconciliation;
- startup order: old legacy + old sessions are present in the first snapshot of a brand-new session;
- snapshot excludes archived memories and other projects' curated memories, excludes the current session from old-session digest, stays within `maxSnapshotChars`, and preserves literal `{{...}}`;
- tool CRUD, dedupe, redaction, subagent write limits, archive/restore, output-schema validation;
- auto extraction rules (Chinese/English cues, project vs user scope, bullet lists, noise/question/secret filtering), startup/incremental lifecycle, caps, idempotence, archived entries not recreated, `/extract` HTTP endpoint;
- HTTP state/import/archive/restore, invalid methods/bodies/oversize requests;
- project identity: normalized Git remote forms (`https`, `ssh`, `git@host:path`) map to one key; two clones at different paths match; local paths fall back to path keys;
- directory sync between simulated devices: compact curated memories + capped project recaps transfer, new device at another path with the same Git remote sees them in its first snapshot and recall; archive state syncs; repeated pull is idempotent; unrelated project/log tracks are not leaked; disabled tracks carried in the cloud are not erased;
- Git sync against a local bare repository: creates a new branch from an empty repo, commits/pushes once, repeated sync is a no-op without new commits, second device pulls and pushes back, first device pulls the update;
- `syncOnStart`: a configured new device pulls in the background at plugin startup without overwriting/pushing the cloud pack;
- sync settings validation and HTTP `/sync/config`, `/sync` endpoints, invalid provider targets/modes;
- DSH 0.4-style client loader registration, tab id/order/locale, and cleanup;
- package exports, bundle row, Node/DSH engine ranges and packed file list.

Live isolated-profile verification (documented in the project handoff and reproducible from synthetic fixtures):

1. `dsh plugin --profile webtest list` shows all four plugins with no incompatible-version warnings.
2. `dsh --profile webtest --no-open --port 0` starts with no "entry did not activate" warnings and no plugin error stack.
3. The Plugins page shows both **插件管家** and **记忆延续** tabs; switching tabs and rescanning/archiving/restoring memory produces no page/console errors.
4. Synthetic old legacy memories and two synthetic old sessions are auto-imported on first boot; stats show them and the tab lists their snippets without any manual import click.
5. HTTP route checks return JSON; the other three plugins' tabs/actions remain present.
6. Deleting a seeded old session removes its automatic history entry after rescan.
7. In the **跨设备云同步** card, selecting the cloud-folder target for a synthetic folder, saving, clicking **合并并同步到云端**, and clicking **拉取云端** succeeds through the real DSH HTTP host. The resulting `memory-sync.json` contains only enabled tracks (4 memories including the auto-extracted profile cue, 2 project recaps, 4 turns in the fixture), the UI shows “同步正常”, and no error-level console entries appear. An actual Git remote is covered by the local bare-repository unit test; real GitHub push uses the same Git provider with the user's credential manager.
8. The **提炼长期记忆** button is visible beside rescan/refresh in the tab and its endpoint returns an extraction summary; the automatic path is covered by synthetic unit tests and by the isolated E2E fixture (a synthetic cue becomes a long-term memory on startup).

No real user session contents are copied into this repository or its test fixtures.
