# Changelog

## 0.1.0 — 2026-12-30

- Initial standalone release for DeepSeek Harness 0.4.
- Long-term curated memory scopes: `user`, `global`, `project`; archive/restore; pinning; exact dedupe; local credential redaction.
- Automatic old-memory continuity:
  - read-only import of legacy `dsh-memory-evolve` files (`MEMORY.md`, `USER.md`, project `KEY.md`/logs/archives, daily logs);
  - read-only, incremental indexing of prior DSH session logs (`*.jsonl.zstd` and `*.jsonl`);
  - optional `sessionPersistence` service catch-up for non-JSONL backends;
  - bounded old-session digest injected into every new session, plus `continuum_recall` for details.
- Tools: `continuum_remember`, `continuum_recall`, `continuum_list`, `continuum_forget`, `continuum_import`.
- Optional on-demand cross-device cloud sync:
  - **Cloud folder** provider (OneDrive/坚果云/Dropbox etc.) via a compact `memory-sync.json`.
  - **Git** provider (private repository) with dedicated cache repo, empty-branch bootstrap, no force push, non-fast-forward re-fetch/merge/retry, and no stored tokens.
  - Project identity by normalized Git remote first (different local clone paths still match), path fallback; portable project keys on memories and history recaps.
  - Selective tracks: `syncUser`, `syncGlobal`, `syncProjects`, `syncProjectHistory` (default on), `syncLogs` (default off); disabled tracks in a remote pack are carried through untouched.
  - Compact project recaps only: newest N root sessions / M turns per project, each turn truncated; no subagent sessions, tool calls, attachments or workspace files.
  - On-demand pull/sync, optional background read-only pull on startup (`syncOnStart`), last-sync status shown in the tab.
- Plugins-page tab **记忆延续 / Memory Continuum** with local HTTP API under `/memory-continuum/api/*` (state, import, memory, sync/config, sync) and a cloud sync settings panel.
- Isolated identifiers for coexistence with Plugin Butler, Delete Session, `dsh-purge-community`, and upstream memory plugins.
- 39 unit tests covering storage, legacy import, history parsing, snapshot budget, tools, HTTP routes, project identity, directory/Git sync with simulated second devices, startup pull, redaction migrations, client registration and package wiring.
- Hardened credential redaction for backtick/JSON/quoted values and auto-migrating existing local history/store entries once; short session ids skip the generic `session-` prefix in snapshots and the UI.
