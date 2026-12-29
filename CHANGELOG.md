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
- Plugins-page tab **记忆延续 / Memory Continuum** with local HTTP API under `/memory-continuum/api/*`.
- Isolated identifiers for coexistence with Plugin Butler, Delete Session, `dsh-purge-community`, and upstream memory plugins.
- 30 unit tests covering storage, legacy import, history parsing, snapshot budget, tools, HTTP routes, client registration and package wiring.
