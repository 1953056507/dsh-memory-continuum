import { createHash, randomBytes } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import { atomicWriteText, backupCorruptFile, withFileLock } from './fsutil.js'
import {
  cleanMultiline,
  collapseWhitespace,
  normalizeProjectPath,
  projectLabel,
  toIso,
  truncateText,
} from './config.js'
import { REDACTION_VERSION, redactSecrets } from './redact.js'

export const SCOPES = Object.freeze(['user', 'global', 'project'])
export const KINDS = Object.freeze(['preference', 'fact', 'decision', 'note', 'log'])

const DEFAULT_KIND = Object.freeze({
  user: 'preference',
  global: 'fact',
  project: 'note',
})

export function contentHash(scope, projectIdentity, content) {
  const normalized = collapseWhitespace(content)
  return createHash('sha256')
    .update(`${scope}\u0000${projectIdentity ?? ''}\u0000${normalized}`)
    .digest('hex')
}

function safeSource(source) {
  const result = {}
  if (source && typeof source === 'object' && !Array.isArray(source)) {
    for (const [key, value] of Object.entries(source)) {
      if (!/^[a-zA-Z][a-zA-Z0-9_-]{0,31}$/.test(key)) continue
      if (typeof value === 'string') result[key] = value.slice(0, 300)
      else if (typeof value === 'boolean' || (typeof value === 'number' && Number.isFinite(value))) result[key] = value
    }
  }
  if (typeof result.type !== 'string' || result.type.length === 0) result.type = 'tool'
  return result
}

function newId() {
  return `mc-${randomBytes(5).toString('hex')}`
}

export class MemoryStore {
  constructor(file, options = {}) {
    this.file = file
    this.lockPath = `${file}.lock`
    this.maxContentChars = options.maxContentChars ?? 4000
    this.redact = options.redactSecrets !== false
    this.logger = options.logger ?? null
    this.warning = null
  }

  #empty() {
    return {
      version: 1,
      updatedAt: new Date().toISOString(),
      memories: [],
      meta: {},
    }
  }

  #read() {
    if (!existsSync(this.file)) return this.#empty()
    try {
      const parsed = JSON.parse(readFileSync(this.file, 'utf8'))
      if (!parsed || typeof parsed !== 'object' || !Array.isArray(parsed.memories)) {
        throw new Error('invalid store shape')
      }
      for (const memory of parsed.memories) {
        if (!memory || typeof memory !== 'object' || typeof memory.id !== 'string' || typeof memory.content !== 'string') {
          throw new Error('invalid memory record')
        }
      }
      if (!parsed.meta || typeof parsed.meta !== 'object' || Array.isArray(parsed.meta)) parsed.meta = {}
      if (typeof parsed.updatedAt !== 'string') parsed.updatedAt = new Date().toISOString()
      return parsed
    } catch (error) {
      const backup = backupCorruptFile(this.file)
      this.warning = `store.json 无法读取，已备份为 ${backup ?? '(备份失败)'}：${error.message}`
      try { this.logger?.warn?.(`[memory-continuum] ${this.warning}`) } catch { /* ignore */ }
      return this.#empty()
    }
  }

  #write(data) {
    data.updatedAt = new Date().toISOString()
    atomicWriteText(this.file, `${JSON.stringify(data, null, 2)}\n`)
  }

  #modify(mutator) {
    return withFileLock(this.lockPath, () => {
      const data = this.#read()
      const outcome = mutator(data)
      if (outcome.changed !== false) this.#write(data)
      return outcome.value
    })
  }

  #prepare(input) {
    if (!input || typeof input !== 'object') throw new Error('记忆参数无效')
    const scope = String(input.scope ?? 'user')
    if (!SCOPES.includes(scope)) throw new Error(`未知记忆范围：${scope}`)
    const kind = String(input.kind ?? DEFAULT_KIND[scope])
    if (!KINDS.includes(kind)) throw new Error(`未知记忆类型：${kind}`)
    const projectPath = scope === 'project' ? normalizeProjectPath(input.projectPath) : null
    const legacyProjectId = typeof input.legacyProjectId === 'string' && input.legacyProjectId.trim()
      ? input.legacyProjectId.trim().slice(0, 64)
      : null
    const projectKey = scope === 'project' && typeof input.projectKey === 'string' && input.projectKey.trim()
      ? input.projectKey.trim().slice(0, 600)
      : null
    if (scope === 'project' && projectPath === null && legacyProjectId === null) {
      throw new Error('project 范围的记忆需要项目路径')
    }
    let content = cleanMultiline(input.content)
    if (content.length === 0) throw new Error('记忆内容不能为空')
    let redacted = false
    if (this.redact) {
      const guarded = redactSecrets(content)
      redacted = guarded.redacted
      content = guarded.text
    }
    content = truncateText(cleanMultiline(content), this.maxContentChars)
    if (content.length === 0) throw new Error('记忆内容不能为空')
    const now = new Date().toISOString()
    const record = {
      id: typeof input.id === 'string' && /^mc-[0-9a-f]{10}$/.test(input.id) ? input.id : newId(),
      scope,
      kind,
      content,
      projectPath,
      projectKey,
      legacyProjectId,
      createdAt: toIso(input.createdAt, now),
      updatedAt: now,
      archived: input.archived === true,
      pinned: input.pinned === true,
      source: safeSource(input.source),
      hash: contentHash(scope, projectKey ?? projectPath ?? legacyProjectId ?? '', content),
    }
    return { record, redacted }
  }

  /**
   * Add one curated memory. Exact duplicates (same scope, project and
   * normalized content) return the existing id instead of creating copies.
   */
  add(input, options = {}) {
    const { record, redacted } = this.#prepare(input)
    return this.#modify((data) => {
      const existing = data.memories.find((memory) => memory.hash === record.hash)
      if (existing) {
        let changed = false
        if (options.reactivate !== false && existing.archived && !record.archived) {
          existing.archived = false
          existing.updatedAt = record.updatedAt
          changed = true
        }
        return {
          changed,
          value: {
            ok: true,
            duplicate: true,
            id: existing.id,
            scope: existing.scope,
            archived: existing.archived,
            redacted,
          },
        }
      }
      let id = record.id
      while (data.memories.some((memory) => memory.id === id)) id = newId()
      record.id = id
      data.memories.push(record)
      return {
        changed: true,
        value: {
          ok: true,
          duplicate: false,
          id: record.id,
          scope: record.scope,
          archived: record.archived,
          redacted,
        },
      }
    })
  }

  /**
   * Batch insert used by read-only legacy import. Malformed entries are
   * skipped and counted instead of aborting the whole import.
   */
  addMany(inputs, options = {}) {
    const prepared = []
    let skipped = 0
    let redacted = 0
    const firstError = { message: null }
    for (const input of inputs) {
      try {
        const item = this.#prepare(input)
        if (item.redacted) redacted += 1
        prepared.push(item.record)
      } catch (error) {
        skipped += 1
        if (firstError.message === null) firstError.message = String(error?.message ?? error)
      }
    }
    if (prepared.length === 0) {
      return { ok: true, added: 0, duplicates: 0, skipped, redacted, error: firstError.message }
    }
    return this.#modify((data) => {
      let added = 0
      let duplicates = 0
      let reactivated = 0
      for (const record of prepared) {
        const existing = data.memories.find((memory) => memory.hash === record.hash)
        if (existing) {
          duplicates += 1
          if (options.reactivate !== false && existing.archived && !record.archived) {
            existing.archived = false
            existing.updatedAt = record.updatedAt
            reactivated += 1
          }
          continue
        }
        let id = record.id
        while (data.memories.some((memory) => memory.id === id)) id = newId()
        record.id = id
        data.memories.push(record)
        added += 1
      }
      return { changed: added > 0 || reactivated > 0, value: { ok: true, added, duplicates, skipped, redacted, error: firstError.message } }
    })
  }

  all() {
    return this.#read().memories
  }

  find(id) {
    if (typeof id !== 'string' || id.trim().length === 0) return []
    const wanted = id.trim()
    const memories = this.#read().memories
    const exact = memories.filter((memory) => memory.id === wanted)
    if (exact.length > 0) return exact
    return memories.filter((memory) => memory.id.startsWith(wanted))
  }

  setArchived(id, archived) {
    return this.#modify((data) => {
      const memory = data.memories.find((item) => item.id === id)
      if (!memory) return { changed: false, value: { ok: false, code: 'NOT_FOUND', id } }
      const next = archived === true
      if (Boolean(memory.archived) === next) {
        return { changed: false, value: { ok: true, id: memory.id, archived: next, changed: false } }
      }
      memory.archived = next
      memory.updatedAt = new Date().toISOString()
      return { changed: true, value: { ok: true, id: memory.id, archived: next, changed: true } }
    })
  }

  #decorate(memory) {
    return {
      ...memory,
      projectLabel: projectLabel(memory.projectPath),
    }
  }

  list(filters = {}) {
    const queryTerms = String(filters.query ?? '').toLowerCase().split(/\s+/).filter(Boolean)
    const projectFilter = filters.projectPath !== undefined && filters.projectPath !== null
      ? normalizeProjectPath(filters.projectPath)
      : null
    const limit = Number.isInteger(filters.limit) && filters.limit >= 0 ? filters.limit : null
    const memories = this.#read().memories
    const result = []
    for (const memory of memories) {
      if (typeof filters.archived === 'boolean' && Boolean(memory.archived) !== filters.archived) continue
      if (filters.scope && filters.scope !== 'all' && memory.scope !== filters.scope) continue
      if (projectFilter !== null && normalizeProjectPath(memory.projectPath) !== projectFilter) continue
      if (filters.projectKey && memory.scope === 'project' && memory.projectKey !== filters.projectKey) continue
      if (filters.legacyProjectId && memory.legacyProjectId !== filters.legacyProjectId) continue
      if (filters.includeLogs === false && memory.kind === 'log') continue
      if (filters.curatedOnly === true && memory.kind === 'log') continue
      if (queryTerms.length > 0) {
        const haystack = String(memory.content ?? '').toLowerCase()
        if (!queryTerms.every((term) => haystack.includes(term))) continue
      }
      result.push(this.#decorate(memory))
    }
    result.sort((a, b) => {
      const pinnedDiff = Number(Boolean(b.pinned)) - Number(Boolean(a.pinned))
      if (pinnedDiff !== 0) return pinnedDiff
      const timeDiff = String(b.updatedAt).localeCompare(String(a.updatedAt))
      if (timeDiff !== 0) return timeDiff
      return String(a.id).localeCompare(String(b.id))
    })
    return limit === null ? result : result.slice(0, limit)
  }

  stats() {
    const memories = this.#read().memories
    const stats = {
      total: memories.length,
      active: 0,
      archived: 0,
      activeCurated: 0,
      archivedCurated: 0,
      activeLogs: 0,
      archivedLogs: 0,
      unmatchedActiveProjects: 0,
      byScope: { user: 0, global: 0, project: 0 },
    }
    for (const memory of memories) {
      const archived = memory.archived === true
      const log = memory.kind === 'log'
      if (archived) stats.archived += 1
      else {
        stats.active += 1
        if (!log) stats.activeCurated += 1
        else stats.activeLogs += 1
        if (memory.scope in stats.byScope) stats.byScope[memory.scope] += 1
        if (memory.scope === 'project' && memory.projectPath === null) stats.unmatchedActiveProjects += 1
      }
      if (archived) {
        if (log) stats.archivedLogs += 1
        else stats.archivedCurated += 1
      }
    }
    return stats
  }

  getMeta(key, fallback = null) {
    const meta = this.#read().meta
    return Object.prototype.hasOwnProperty.call(meta, key) ? meta[key] : fallback
  }

  setMeta(key, value) {
    return this.#modify((data) => {
      const before = JSON.stringify(data.meta[key] ?? null)
      const after = JSON.stringify(value ?? null)
      data.meta[key] = value ?? null
      return { changed: before !== after, value: data.meta[key] }
    })
  }

  /**
   * Backfill a stable project identity on records created before projectKey
   * existed. Hash is recomputed against the new identity so cross-device sync
   * dedupe remains consistent.
   */
  updateProjectKeys(updates) {
    if (!Array.isArray(updates) || updates.length === 0) return { updated: 0 }
    return this.#modify((data) => {
      let updated = 0
      for (const update of updates) {
        if (!update || typeof update.id !== 'string' || typeof update.projectKey !== 'string') continue
        const memory = data.memories.find((item) => item.id === update.id)
        if (!memory || memory.scope !== 'project' || !update.projectKey.trim()) continue
        if (memory.projectKey === update.projectKey) continue
        memory.projectKey = update.projectKey.trim().slice(0, 600)
        memory.hash = contentHash(memory.scope, memory.projectKey ?? memory.projectPath ?? memory.legacyProjectId ?? '', memory.content)
        updated += 1
      }
      return { changed: updated > 0, value: { updated } }
    })
  }

  /** Re-apply the current redaction rules to records persisted by older builds. */
  migrateRedaction() {
    if (!this.redact) return { updated: 0 }
    return this.#modify((data) => {
      if (data.meta.redactionVersion === REDACTION_VERSION) return { changed: false, value: { updated: 0 } }
      let updated = 0
      for (const memory of data.memories) {
        const guarded = redactSecrets(memory.content)
        if (!guarded.redacted) continue
        memory.content = truncateText(cleanMultiline(guarded.text), this.maxContentChars)
        memory.hash = contentHash(memory.scope, memory.projectKey ?? memory.projectPath ?? memory.legacyProjectId ?? '', memory.content)
        updated += 1
      }
      data.meta.redactionVersion = REDACTION_VERSION
      return { changed: true, value: { updated } }
    })
  }

  /**
   * Merge synced memories using last-write-wins per id/content hash. Remote
   * records keep their stable ids so two devices converge instead of cloning
   * the same memory forever.
   */
  mergeSyncedMemories(records) {
    if (!Array.isArray(records) || records.length === 0) return { added: 0, updated: 0, skipped: 0 }
    return this.#modify((data) => {
      let added = 0
      let updated = 0
      let skipped = 0
      for (const incoming of records) {
        if (!incoming || typeof incoming !== 'object') {
          skipped += 1
          continue
        }
        let prepared
        try {
          prepared = this.#prepare({
            id: incoming.id,
            content: incoming.content,
            scope: incoming.scope,
            kind: incoming.kind,
            projectPath: incoming.projectPath,
            projectKey: incoming.projectKey,
            legacyProjectId: incoming.legacyProjectId,
            archived: incoming.archived === true,
            pinned: incoming.pinned === true,
            createdAt: incoming.createdAt,
            source: {
              type: 'sync',
              ...(typeof incoming.source?.type === 'string' ? { originType: incoming.source.type } : {}),
              synced: true,
            },
          })
        } catch {
          skipped += 1
          continue
        }
        const remote = prepared.record
        remote.updatedAt = toIso(incoming.updatedAt, remote.updatedAt)
        const existing = data.memories.find((memory) => memory.id === remote.id)
          ?? data.memories.find((memory) => memory.hash === remote.hash)
        if (existing) {
          if (String(remote.updatedAt) > String(existing.updatedAt)) {
            existing.content = remote.content
            existing.kind = remote.kind
            existing.scope = remote.scope
            existing.projectPath = remote.projectPath
            existing.projectKey = remote.projectKey
            existing.legacyProjectId = remote.legacyProjectId
            existing.archived = remote.archived
            existing.pinned = remote.pinned
            existing.hash = remote.hash
            existing.updatedAt = remote.updatedAt
            existing.source = remote.source
            updated += 1
          } else {
            skipped += 1
          }
          continue
        }
        let id = remote.id
        if (typeof incoming.id !== 'string' || !/^mc-[0-9a-f]{10}$/.test(incoming.id) || data.memories.some((memory) => memory.id === id)) {
          while (data.memories.some((memory) => memory.id === id)) id = newId()
        }
        remote.id = id
        data.memories.push(remote)
        added += 1
      }
      return { changed: added > 0 || updated > 0, value: { added, updated, skipped } }
    })
  }

  /** Read-only convenience for tests and diagnostics. */
  get rawFile() {
    return this.file
  }
}
