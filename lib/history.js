import zlib from 'node:zlib'
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'
import { atomicWriteText, backupCorruptFile, withFileLock } from './fsutil.js'
import {
  cleanMultiline,
  dayStamp,
  normalizeProjectPath,
  projectLabel,
  sameProjectPath,
  toIso,
  truncateText,
} from './config.js'
import { REDACTION_VERSION, redactSecrets } from './redact.js'

export const HISTORY_VERSION = 1
const MAX_PARSE_JSON_LINES = 1_000_000

/** Extract only visible text parts; tool calls/results and thinking are ignored. */
export function extractTextParts(content) {
  if (typeof content === 'string') return content
  if (!Array.isArray(content)) return ''
  return content
    .filter((part) => part && part.type === 'text' && typeof part.text === 'string')
    .map((part) => part.text)
    .join('\n')
}

function prepareHistoryText(value, maxChars, redact) {
  let text = cleanMultiline(value)
  if (redact) text = redactSecrets(text).text
  return truncateText(cleanMultiline(text), maxChars)
}

/**
 * Turn stored session records into compact human/assistant turns. Only real
 * human messages are indexed: runtime context, tool notices, skill catalogs
 * and relayed agent traffic are intentionally excluded.
 */
export function parseSessionRecords(records, options = {}) {
  if (!Array.isArray(records)) throw new Error('session log is not an array')
  let header = options.header ?? null
  let events = records
  if (records.length > 0 && records[0]?.type === 'session') {
    header = records[0]
    events = records.slice(1)
  }
  header = header && typeof header === 'object' ? header : {}
  const id = String(header.id ?? options.sessionId ?? '').trim()
  if (id.length === 0) throw new Error('session log has no session id')
  const maxTurnChars = options.maxTurnChars ?? 6000
  const redact = options.redactSecrets !== false
  const createdAt = toIso(header.createdAt, toIso(options.createdAt))
  let updatedAt = createdAt
  let title = null
  const turns = new Map()
  const pendingUsers = []
  let insertion = 0
  let currentTurn = null

  const ensureTurn = (key, turnNumber, at) => {
    let turn = turns.get(key)
    if (!turn) {
      turn = {
        order: insertion++,
        turn: typeof turnNumber === 'number' ? turnNumber : null,
        userParts: [],
        assistantRaw: '',
        at: at ?? null,
      }
      turns.set(key, turn)
    }
    return turn
  }

  const addUserText = (turn, text) => {
    if (!turn.userParts.includes(text)) turn.userParts.push(text)
  }

  const flushPendingUsers = (key, turnNumber, at) => {
    if (pendingUsers.length === 0) return
    const turn = ensureTurn(key, turnNumber, at)
    for (const pending of pendingUsers) {
      addUserText(turn, pending.text)
      if (turn.at === null || pending.at < turn.at) turn.at = pending.at
    }
    pendingUsers.length = 0
  }

  for (const event of events) {
    if (!event || typeof event !== 'object') continue
    if (typeof event.time === 'number' && Number.isFinite(event.time)) {
      const eventIso = toIso(event.time, updatedAt)
      if (eventIso > updatedAt) updatedAt = eventIso
    }
    const data = event.data && typeof event.data === 'object' ? event.data : {}
    if (event.type === 'session/title') {
      if (typeof data.title === 'string' && data.title.trim().length > 0) title = data.title.trim()
      continue
    }
    if (event.type === 'turn/start') {
      if (typeof data.turn === 'number' || typeof data.turn === 'string') {
        currentTurn = data.turn
        flushPendingUsers(`t:${String(currentTurn)}`, data.turn, toIso(event.time, createdAt))
      }
      continue
    }
    if (event.type === 'user/message') {
      if (data.source?.kind !== 'user') continue
      const text = cleanMultiline(extractTextParts(data.content))
      if (text.length === 0) continue
      const at = toIso(event.time, createdAt)
      if (data.turn !== undefined) {
        const turn = ensureTurn(`t:${String(data.turn)}`, data.turn, at)
        addUserText(turn, text)
      } else {
        // Real DSH v4 logs omit `turn` on user/message and put it on the
        // following turn/start + assistant/message. Buffer until that turn is
        // announced so the user prompt pairs with its own assistant answer.
        pendingUsers.push({ text, at, seq: event.seq ?? insertion })
      }
      continue
    }
    if (event.type === 'assistant/message') {
      const message = data.message && typeof data.message === 'object' ? data.message : data
      const text = cleanMultiline(extractTextParts(message?.content ?? data.content))
      if (text.length === 0) continue
      const turnNumber = data.turn ?? currentTurn
      const at = toIso(event.time, createdAt)
      if (turnNumber !== undefined && turnNumber !== null) {
        flushPendingUsers(`t:${String(turnNumber)}`, turnNumber, at)
        currentTurn = turnNumber
      }
      const key = turnNumber !== undefined && turnNumber !== null
        ? `t:${String(turnNumber)}`
        : `e:${String(event.seq ?? insertion)}`
      const turn = ensureTurn(key, turnNumber, at)
      // The last visible text in a turn is the assistant's final answer.
      turn.assistantRaw = text
      if (turn.at === null) turn.at = at
    }
  }
  // A prompt with no following assistant turn is still useful history.
  for (const pending of pendingUsers) {
    const turn = ensureTurn(`e:${String(pending.seq)}`, null, pending.at)
    addUserText(turn, pending.text)
  }

  const normalizedTurns = []
  for (const turn of Array.from(turns.values()).sort((a, b) => a.order - b.order)) {
    const user = prepareHistoryText(turn.userParts.join('\n\n'), maxTurnChars, redact)
    const assistant = prepareHistoryText(turn.assistantRaw, maxTurnChars, redact)
    if (user.length === 0 && assistant.length === 0) continue
    normalizedTurns.push({
      turn: turn.turn ?? normalizedTurns.length + 1,
      at: turn.at ?? createdAt,
      user,
      assistant,
    })
  }

  const rawCwd = typeof header.cwd === 'string' && header.cwd.length > 0 ? header.cwd : null
  const projectPath = normalizeProjectPath(rawCwd)
  const firstUser = normalizedTurns.find((turn) => turn.user.length > 0)?.user ?? ''
  const derivedTitle = firstUser.split('\n')[0].trim().slice(0, 60)
  const finalTitle = title ?? (derivedTitle.length > 0 ? derivedTitle : `历史会话 ${id.slice(0, 8)}`)
  return {
    id,
    title: finalTitle,
    rawCwd,
    projectPath,
    origin: typeof header.origin === 'string' ? header.origin : 'root',
    parentSession: typeof header.parentSession === 'string' ? header.parentSession : null,
    createdAt,
    updatedAt,
    turns: normalizedTurns,
    stats: {
      turns: normalizedTurns.length,
      userTurns: normalizedTurns.filter((turn) => turn.user.length > 0).length,
      assistantTurns: normalizedTurns.filter((turn) => turn.assistant.length > 0).length,
    },
  }
}

export function listSessionLogFiles(sessionsDir, maxFiles = 2000) {
  if (!sessionsDir || !existsSync(sessionsDir)) return []
  const found = []
  const walk = (dir, depth) => {
    if (depth > 6 || found.length >= maxFiles) return
    let entries
    try {
      entries = readdirSync(dir, { withFileTypes: true })
    } catch {
      return
    }
    for (const entry of entries) {
      if (found.length >= maxFiles) break
      const full = join(dir, entry.name)
      if (entry.isDirectory()) {
        walk(full, depth + 1)
      } else if (entry.isFile() && (entry.name.endsWith('.jsonl.zstd') || entry.name.endsWith('.jsonl'))) {
        found.push(full)
      }
    }
  }
  walk(sessionsDir, 0)
  found.sort()
  return found
}

export function readSessionLogFile(file, options = {}) {
  const maxBytes = options.maxBytes ?? 64 * 1024 * 1024
  const info = statSync(file)
  if (info.size > maxBytes) throw new Error(`session log exceeds ${maxBytes} bytes`)
  let buffer = readFileSync(file)
  if (file.endsWith('.zstd')) {
    const decompress = zlib.zstdDecompressSync
    if (typeof decompress !== 'function') {
      throw new Error('this Node.js runtime has no built-in zstd decompression')
    }
    buffer = decompress(buffer)
  }
  const lines = buffer.toString('utf8').split('\n')
  if (lines.length > MAX_PARSE_JSON_LINES) throw new Error('session log has too many lines')
  const records = []
  let badLines = 0
  for (const line of lines) {
    if (line.trim().length === 0) continue
    try {
      records.push(JSON.parse(line))
    } catch {
      badLines += 1
    }
  }
  if (records.length === 0) throw new Error('session log has no readable JSON records')
  return { records, badLines }
}

export function parseSessionLogFile(file, options = {}) {
  const { records } = readSessionLogFile(file, options)
  return parseSessionRecords(records, options)
}

export function queryTokens(query) {
  const normalized = String(query ?? '').toLowerCase().trim()
  if (normalized.length === 0) return []
  const tokens = new Set([normalized])
  const words = normalized
    .split(/[\s,，。.!！?？;；:：、"'“”‘’()（）[\]{}<>|/\\]+/)
    .map((word) => word.trim())
    .filter(Boolean)
  for (const word of words) {
    if (word.length >= 2) tokens.add(word)
    const cjkRuns = word.match(/[\u3400-\u9fff]+/g) ?? []
    for (const run of cjkRuns) {
      if (run.length < 2) continue
      for (let index = 0; index < run.length - 1; index += 1) tokens.add(run.slice(index, index + 2))
      for (let index = 0; index < run.length - 2; index += 1) tokens.add(run.slice(index, index + 3))
    }
  }
  return Array.from(tokens).filter((token) => token.length > 0)
}

export function scoreText(text, query) {
  const normalizedQuery = String(query ?? '').toLowerCase().trim()
  if (normalizedQuery.length === 0) return 1
  const haystack = String(text ?? '').toLowerCase()
  let score = haystack.includes(normalizedQuery) ? 20 : 0
  for (const token of queryTokens(normalizedQuery)) {
    if (token === normalizedQuery) continue
    if (haystack.includes(token)) score += Math.min(6, token.length)
  }
  return score
}

function matchesProject(session, context) {
  if (!context) return false
  if (context.projectKey && session.projectKey && context.projectKey === session.projectKey) return true
  return sameProjectPath(session.projectPath, context.projectPath)
}

function emptyHistory() {
  return {
    version: HISTORY_VERSION,
    updatedAt: new Date().toISOString(),
    files: {},
    sessions: {},
    meta: {},
  }
}

export class HistoryIndex {
  constructor(file, options = {}) {
    this.file = file
    this.lockPath = `${file}.lock`
    this.maxTurnChars = options.maxTurnChars ?? 6000
    this.redactSecrets = options.redactSecrets !== false
    this.logger = options.logger ?? null
    this.cache = null
    this.warning = null
    this.lastSyncAt = 0
    this.lastSyncSummary = null
    this.lastServiceSync = null
  }

  #read() {
    if (!existsSync(this.file)) return emptyHistory()
    try {
      const info = statSync(this.file)
      if (this.cache && this.cache.mtimeMs === info.mtimeMs && this.cache.size === info.size) {
        return this.cache.data
      }
      const parsed = JSON.parse(readFileSync(this.file, 'utf8'))
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('invalid history shape')
      if (!parsed.files || typeof parsed.files !== 'object' || Array.isArray(parsed.files)) parsed.files = {}
      if (!parsed.sessions || typeof parsed.sessions !== 'object' || Array.isArray(parsed.sessions)) parsed.sessions = {}
      if (!parsed.meta || typeof parsed.meta !== 'object' || Array.isArray(parsed.meta)) parsed.meta = {}
      this.cache = { mtimeMs: info.mtimeMs, size: info.size, data: parsed }
      return parsed
    } catch (error) {
      const backup = backupCorruptFile(this.file)
      this.cache = null
      this.warning = `history.json 无法读取，已备份为 ${backup ?? '(备份失败)'}：${error.message}`
      try { this.logger?.warn?.(`[memory-continuum] ${this.warning}`) } catch { /* ignore */ }
      return emptyHistory()
    }
  }

  #write(data) {
    data.version = HISTORY_VERSION
    data.updatedAt = new Date().toISOString()
    atomicWriteText(this.file, `${JSON.stringify(data)}\n`)
    this.cache = null
  }

  #modify(mutator) {
    return withFileLock(this.lockPath, () => {
      const data = this.#read()
      const outcome = mutator(data)
      if (outcome.changed !== false) this.#write(data)
      return outcome.value
    })
  }

  stats() {
    const data = this.#read()
    const sessions = Object.values(data.sessions)
      .filter((session) => Array.isArray(session.turns) && session.turns.length > 0)
    let turns = 0
    let userTurns = 0
    let assistantTurns = 0
    let latestAt = null
    for (const session of sessions) {
      for (const turn of session.turns ?? []) {
        turns += 1
        if (turn.user) userTurns += 1
        if (turn.assistant) assistantTurns += 1
      }
      if (latestAt === null || String(session.updatedAt) > latestAt) latestAt = String(session.updatedAt)
    }
    return {
      sessions: sessions.length,
      turns,
      userTurns,
      assistantTurns,
      rootSessions: sessions.filter((session) => session.origin !== 'subagent').length,
      subagentSessions: sessions.filter((session) => session.origin === 'subagent').length,
      serviceSessions: sessions.filter((session) => session.source === 'service').length,
      latestAt,
    }
  }

  getKnownProjectPaths() {
    const data = this.#read()
    const values = new Set()
    for (const session of Object.values(data.sessions)) {
      if (typeof session.rawCwd === 'string' && session.rawCwd.length > 0) values.add(session.rawCwd)
      if (typeof session.projectPath === 'string' && session.projectPath.length > 0) values.add(session.projectPath)
    }
    return Array.from(values)
  }

  /** Read-only view of indexed sessions for memory extraction. */
  getSessions() {
    return Object.values(this.#read().sessions)
  }

  runtimeMeta() {
    return {
      lastSyncAt: this.lastSyncAt > 0 ? new Date(this.lastSyncAt).toISOString() : null,
      lastSyncSummary: this.lastSyncSummary,
      lastServiceSync: this.lastServiceSync,
      warning: this.warning,
    }
  }

  /**
   * Incrementally index on-disk DSH session logs. Unchanged files are skipped
   * by size+mtime; removed session logs are removed from the index so the
   * delete-session plugin is not contradicted by stale auto-imported history.
   */
  syncFromDisk(sessionsDir, options = {}) {
    const force = options.force === true
    const throttleMs = options.throttleMs ?? 0
    const nowMs = Date.now()
    if (!force && throttleMs > 0 && this.lastSyncAt > 0 && nowMs - this.lastSyncAt < throttleMs) {
      return this.lastSyncSummary ?? {
        found: existsSync(sessionsDir),
        scanned: 0,
        parsed: 0,
        unchanged: 0,
        failed: 0,
        removedSessions: 0,
        removedFiles: 0,
        throttled: true,
      }
    }
    const existedAtStart = existsSync(sessionsDir)
    if (!existedAtStart) {
      const summary = {
        found: false,
        scanned: 0,
        parsed: 0,
        unchanged: 0,
        failed: 0,
        removedSessions: 0,
        removedFiles: 0,
      }
      this.lastSyncAt = nowMs
      this.lastSyncSummary = summary
      return summary
    }
    const maxFiles = options.maxFiles ?? 2000
    const maxBytes = options.maxBytes ?? 64 * 1024 * 1024
    let files = listSessionLogFiles(sessionsDir, maxFiles)
    if (files.length === 0) {
      // Re-check after listing so a transient unreadable directory does not
      // erase the history index.
      try {
        if (readdirSync(sessionsDir).length > 0) files = []
      } catch {
        return this.lastSyncSummary ?? {
          found: true,
          scanned: 0,
          parsed: 0,
          unchanged: 0,
          failed: 0,
          removedSessions: 0,
          removedFiles: 0,
        }
      }
    }
    const summary = {
      found: true,
      scanned: files.length,
      parsed: 0,
      unchanged: 0,
      failed: 0,
      removedSessions: 0,
      removedFiles: 0,
      throttled: false,
    }
    this.#modify((data) => {
      const presentKeys = new Set()
      for (const file of files) {
        const key = relative(sessionsDir, file).replace(/\\/g, '/')
        presentKeys.add(key)
        let info
        try {
          info = statSync(file)
        } catch (error) {
          summary.failed += 1
          data.files[key] = {
            signature: 'stat-error',
            error: truncateText(String(error?.message ?? error), 200),
            parsedAt: new Date().toISOString(),
          }
          continue
        }
        const signature = `${info.size}:${info.mtimeMs}`
        const previous = data.files[key]
        if (!force && previous?.signature === signature) {
          summary.unchanged += 1
          continue
        }
        try {
          const session = parseSessionLogFile(file, {
            maxBytes,
            maxTurnChars: this.maxTurnChars,
            redactSecrets: this.redactSecrets,
          })
          if (session.projectPath !== null && typeof options.projectKeyFor === 'function') {
            try { session.projectKey = options.projectKeyFor(session.projectPath) ?? null } catch { session.projectKey = null }
          } else if (session.projectKey === undefined) {
            session.projectKey = null
          }
          data.sessions[session.id] = {
            ...session,
            source: 'disk',
            fileKey: key,
            signature,
          }
          data.files[key] = {
            signature,
            sessionId: session.id,
            parsedAt: new Date().toISOString(),
          }
          summary.parsed += 1
        } catch (error) {
          summary.failed += 1
          data.files[key] = {
            signature,
            error: truncateText(String(error?.message ?? error), 200),
            parsedAt: new Date().toISOString(),
          }
        }
      }
      for (const key of Object.keys(data.files)) {
        if (!presentKeys.has(key)) {
          delete data.files[key]
          summary.removedFiles += 1
        }
      }
      for (const [id, session] of Object.entries(data.sessions)) {
        if (session.source === 'disk' && !presentKeys.has(session.fileKey)) {
          delete data.sessions[id]
          summary.removedSessions += 1
        }
      }
      const changed = summary.parsed > 0
        || summary.failed > 0
        || summary.removedFiles > 0
        || summary.removedSessions > 0
      if (changed) data.meta.lastDiskSync = { ...summary, at: new Date().toISOString() }
      return { changed, value: null }
    })
    this.lastSyncAt = Date.now()
    this.lastSyncSummary = summary
    return summary
  }

  /** Optional service-backed catch-up for non-JSONL persistence backends. */
  async syncFromService(service, options = {}) {
    if (!service || typeof service.list !== 'function' || typeof service.open !== 'function') {
      return { supported: false, listed: 0, parsed: 0, skipped: 0, failed: 0, removed: 0 }
    }
    const snapshots = await service.list({ signal: options.signal })
    if (!Array.isArray(snapshots)) {
      return { supported: false, listed: 0, parsed: 0, skipped: 0, failed: 0, removed: 0 }
    }
    const existingData = this.#read()
    const parsedSessions = []
    const presentIds = new Set()
    const summary = { supported: true, listed: snapshots.length, parsed: 0, skipped: 0, failed: 0, removed: 0 }
    for (const snapshot of snapshots) {
      const header = snapshot?.header ?? {}
      const id = typeof header.id === 'string' ? header.id : ''
      if (id.length === 0) continue
      presentIds.add(id)
      const existing = existingData.sessions[id]
      const revision = snapshot.revision === undefined ? '' : String(snapshot.revision)
      const eventCount = typeof snapshot.eventCount === 'number' ? snapshot.eventCount : null
      if (existing && existing.source === 'disk') {
        summary.skipped += 1
        continue
      }
      if (existing && existing.source === 'service'
        && ((eventCount !== null && existing.eventCount === eventCount)
          || (eventCount === null && existing.serviceRevision === revision))) {
        summary.skipped += 1
        continue
      }
      let handle = null
      try {
        handle = await service.open(id, 'read', { signal: options.signal })
        const read = await handle.read()
        const events = Array.isArray(read) ? read : (Array.isArray(read?.events) ? read.events : [])
        const session = parseSessionRecords(events, {
          header,
          sessionId: id,
          maxTurnChars: this.maxTurnChars,
          redactSecrets: this.redactSecrets,
        })
        if (session.projectPath !== null && typeof options.projectKeyFor === 'function') {
          try { session.projectKey = options.projectKeyFor(session.projectPath) ?? null } catch { session.projectKey = null }
        } else if (session.projectKey === undefined) {
          session.projectKey = null
        }
        parsedSessions.push({
          ...session,
          source: 'service',
          eventCount,
          serviceRevision: revision,
        })
        summary.parsed += 1
      } catch {
        summary.failed += 1
      } finally {
        try { await handle?.close?.() } catch { /* ignore */ }
      }
    }
    this.#modify((data) => {
      let removed = 0
      for (const session of parsedSessions) {
        if (data.sessions[session.id]?.source === 'disk') continue
        data.sessions[session.id] = session
      }
      for (const [id, session] of Object.entries(data.sessions)) {
        if (session.source === 'service' && !presentIds.has(id)) {
          delete data.sessions[id]
          removed += 1
        }
      }
      summary.removed = removed
      const changed = summary.parsed > 0 || removed > 0
      if (changed) data.meta.lastServiceSync = { ...summary, at: new Date().toISOString() }
      return { changed, value: null }
    })
    this.lastServiceSync = summary
    return summary
  }

  /** Attach resolved project identities to sessions indexed before keys existed. */
  enrichProjectKeys(projectKeyFor) {
    if (typeof projectKeyFor !== 'function') return { updated: 0 }
    return this.#modify((data) => {
      let updated = 0
      for (const session of Object.values(data.sessions)) {
        if (session.projectPath === null || session.projectPath === undefined) continue
        if (typeof session.projectKey === 'string' && session.projectKey.length > 0) continue
        let key = null
        try { key = projectKeyFor(session.projectPath) } catch { key = null }
        session.projectKey = typeof key === 'string' && key.length > 0 ? key : `path:${session.projectPath}`
        updated += 1
      }
      return { changed: updated > 0, value: { updated } }
    })
  }

  /** Re-truncate/re-redact turns saved by older builds (including synced recaps). */
  migrateRedaction() {
    if (!this.redactSecrets) return { updated: 0 }
    return this.#modify((data) => {
      if (data.meta.redactionVersion === REDACTION_VERSION) return { changed: false, value: { updated: 0 } }
      let updated = 0
      for (const session of Object.values(data.sessions)) {
        for (const turn of session.turns ?? []) {
          const before = `${turn.user ?? ''}\u0000${turn.assistant ?? ''}`
          turn.user = prepareHistoryText(turn.user ?? '', this.maxTurnChars, true)
          turn.assistant = prepareHistoryText(turn.assistant ?? '', this.maxTurnChars, true)
          if (`${turn.user}\u0000${turn.assistant}` !== before) updated += 1
        }
      }
      data.meta.redactionVersion = REDACTION_VERSION
      return { changed: true, value: { updated } }
    })
  }

  /**
   * Merge compact project recaps pulled from a sync pack. Remote sessions are
   * stored with source="sync"; local disk/service sessions always win if ids
   * collide. Last-write-wins on updatedAt for repeated sync sessions.
   */
  importSyncedSessions(sessions) {
    if (!Array.isArray(sessions) || sessions.length === 0) return { added: 0, updated: 0, skipped: 0 }
    return this.#modify((data) => {
      let added = 0
      let updated = 0
      let skipped = 0
      for (const incoming of sessions) {
        if (!incoming || typeof incoming !== 'object' || typeof incoming.id !== 'string' || !Array.isArray(incoming.turns)) {
          skipped += 1
          continue
        }
        const turns = []
        for (const [index, rawTurn] of incoming.turns.entries()) {
          if (!rawTurn || typeof rawTurn !== 'object') continue
          const user = prepareHistoryText(rawTurn.user ?? '', this.maxTurnChars, this.redactSecrets)
          const assistant = prepareHistoryText(rawTurn.assistant ?? '', this.maxTurnChars, this.redactSecrets)
          if (user.length === 0 && assistant.length === 0) continue
          turns.push({
            turn: typeof rawTurn.turn === 'number' ? rawTurn.turn : index + 1,
            at: toIso(rawTurn.at ?? incoming.updatedAt),
            user,
            assistant,
          })
        }
        if (turns.length === 0 || incoming.id.length === 0) {
          skipped += 1
          continue
        }
        const incomingUpdatedAt = toIso(incoming.updatedAt ?? incoming.createdAt)
        const existing = data.sessions[incoming.id]
        if (existing && (existing.source === 'disk' || existing.source === 'service')) {
          skipped += 1
          continue
        }
        if (existing && existing.source === 'sync' && String(existing.updatedAt) >= String(incomingUpdatedAt)) {
          skipped += 1
          continue
        }
        const projectPath = normalizeProjectPath(incoming.projectPath ?? incoming.rawCwd)
        const synced = {
          id: incoming.id,
          title: typeof incoming.title === 'string' && incoming.title.trim() ? incoming.title.trim().slice(0, 120) : `同步会话 ${incoming.id.slice(0, 8)}`,
          rawCwd: typeof incoming.rawCwd === 'string' ? incoming.rawCwd : null,
          projectPath,
          projectKey: typeof incoming.projectKey === 'string' && incoming.projectKey.length > 0 ? incoming.projectKey : (projectPath ? `path:${projectPath}` : null),
          origin: incoming.origin === 'subagent' ? 'subagent' : 'root',
          parentSession: null,
          createdAt: toIso(incoming.createdAt, toIso(incoming.updatedAt)),
          updatedAt: incomingUpdatedAt,
          turns,
          stats: {
            turns: turns.length,
            userTurns: turns.filter((turn) => turn.user.length > 0).length,
            assistantTurns: turns.filter((turn) => turn.assistant.length > 0).length,
          },
          source: 'sync',
          syncedAt: new Date().toISOString(),
        }
        data.sessions[synced.id] = synced
        if (existing) updated += 1
        else added += 1
      }
      return { changed: added > 0 || updated > 0, value: { added, updated, skipped } }
    })
  }

  recent(limit = 10, options = {}) {
    const data = this.#read()
    const maxChars = options.maxChars ?? 900
    const items = []
    const sessions = Object.values(data.sessions).sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)))
    for (const session of sessions) {
      const turns = Array.isArray(session.turns) ? session.turns : []
      for (let index = turns.length - 1; index >= 0; index -= 1) {
        const turn = turns[index]
        if (!turn.user && !turn.assistant) continue
        items.push({
          id: `${session.id}#${turn.turn}`,
          sessionId: session.id,
          title: session.title,
          date: turn.at ?? session.updatedAt,
          project: projectLabel(session.projectPath) || '',
          user: truncateText(turn.user, Math.floor(maxChars / 2)),
          assistant: truncateText(turn.assistant, maxChars),
        })
        if (items.length >= limit) return items
      }
    }
    return items
  }

  /**
   * Compact project recaps for cloud sync: root sessions only, newest first,
   * capped by sessions/turns per project. This deliberately is not a full
   * history export; it is the small slice needed to recognize a project on a
   * new device and save re-explanation tokens.
   */
  sessionsForSync(options = {}) {
    const data = this.#read()
    const maxSessions = Math.max(1, options.maxSessionsPerProject ?? 6)
    const maxTurns = Math.max(1, options.maxTurnsPerProject ?? 12)
    const maxTurnChars = Math.max(100, options.maxTurnChars ?? 1200)
    const groups = new Map()
    for (const session of Object.values(data.sessions)) {
      if (session.origin === 'subagent') continue
      if (!Array.isArray(session.turns)) continue
      const turns = session.turns.filter((turn) => turn.user || turn.assistant)
      if (turns.length === 0) continue
      const projectPath = normalizeProjectPath(session.projectPath)
      if (projectPath === null) continue
      const projectKey = typeof session.projectKey === 'string' && session.projectKey.length > 0
        ? session.projectKey
        : `path:${projectPath}`
      const group = groups.get(projectKey) ?? []
      group.push({ session, turns, projectPath, projectKey })
      groups.set(projectKey, group)
    }
    const result = []
    for (const group of groups.values()) {
      group.sort((a, b) => String(b.session.updatedAt).localeCompare(String(a.session.updatedAt)))
      let turnsLeft = maxTurns
      let sessionsSelected = 0
      for (const entry of group) {
        if (turnsLeft <= 0 || sessionsSelected >= maxSessions) break
        const selectedTurns = entry.turns.slice(-turnsLeft).map((turn) => ({
          turn: turn.turn,
          at: turn.at,
          user: truncateText(turn.user ?? '', maxTurnChars),
          assistant: truncateText(turn.assistant ?? '', maxTurnChars),
        }))
        if (selectedTurns.length === 0) continue
        turnsLeft -= selectedTurns.length
        sessionsSelected += 1
        result.push({
          id: entry.session.id,
          title: entry.session.title,
          projectPath: entry.projectPath,
          projectKey: entry.projectKey,
          origin: 'root',
          createdAt: entry.session.createdAt,
          updatedAt: entry.session.updatedAt,
          turns: selectedTurns,
        })
      }
    }
    result.sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)) || a.id.localeCompare(b.id))
    return result
  }

  search(query, options = {}) {
    const normalizedQuery = String(query ?? '').trim()
    const limit = Math.max(1, Math.min(50, options.limit ?? 8))
    const onlyProject = options.onlyProject
      ?? (options.onlyProjectPath ? { projectPath: options.onlyProjectPath, projectKey: options.onlyProjectKey ?? null } : null)
    const currentProject = options.currentProject
      ?? (options.currentProjectPath ? { projectPath: options.currentProjectPath, projectKey: options.currentProjectKey ?? null } : null)
    if (normalizedQuery.length === 0) {
      return this.recent(limit).map((item) => ({ ...item, score: 1, type: 'history', kind: 'history', scope: 'history', source: 'session', text: `${item.user}\n${item.assistant}`.trim() }))
    }
    const data = this.#read()
    const candidates = []
    for (const session of Object.values(data.sessions)) {
      if (onlyProject && !matchesProject(session, onlyProject)) continue
      const sameProject = currentProject !== null && matchesProject(session, currentProject)
      for (const turn of session.turns ?? []) {
        const haystack = `${turn.user}\n${turn.assistant}`
        let score = scoreText(haystack, normalizedQuery)
        if (score <= 0) continue
        if (sameProject) score += 4
        if (session.origin !== 'subagent') score += 1
        candidates.push({
          type: 'history',
          kind: 'history',
          scope: 'history',
          source: 'session',
          id: `${session.id}#${turn.turn}`,
          sessionId: session.id,
          title: session.title,
          date: turn.at ?? session.updatedAt,
          project: projectLabel(session.projectPath) || '',
          user: turn.user,
          assistant: turn.assistant,
          text: truncateText([turn.user, turn.assistant].filter(Boolean).join('\n'), 1400),
          score,
          _updatedAt: session.updatedAt,
        })
      }
    }
    candidates.sort((a, b) => {
      if (b.score !== a.score) return b.score - a.score
      const dateDiff = String(b.date).localeCompare(String(a.date))
      if (dateDiff !== 0) return dateDiff
      return String(b._updatedAt).localeCompare(String(a._updatedAt))
    })
    return candidates.slice(0, limit).map(({ _updatedAt, ...item }) => item)
  }

  /**
   * Pick a bounded set of old-session snippets for automatic context
   * injection. Same-project history wins; when little or none exists, recent
   * root sessions from other projects fill a small fallback budget so a newly
   * opened workspace still inherits older working context.
   */
  digest(options = {}) {
    const data = this.#read()
    const currentSessionId = options.currentSessionId ?? null
    const currentProject = {
      projectPath: normalizeProjectPath(options.projectPath),
      projectKey: options.projectKey ?? null,
    }
    const maxItems = Math.max(0, options.maxItems ?? 6)
    const fallbackGlobal = options.fallbackGlobal !== false
    const sessions = Object.values(data.sessions)
      .filter((session) => session.id !== currentSessionId)
      .filter((session) => Array.isArray(session.turns) && session.turns.some((turn) => turn.user || turn.assistant))
    const toItem = (session, turn, sameProject) => ({
      sessionId: session.id,
      title: session.title,
      date: turn.at ?? session.updatedAt,
      project: projectLabel(session.projectPath) || '',
      user: turn.user ?? '',
      assistant: turn.assistant ?? '',
      sameProject,
      turn: turn.turn,
    })
    const primarySessions = sessions
      .filter((session) => matchesProject(session, currentProject))
      .sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)))
    const primaryItems = []
    for (const session of primarySessions) {
      const turns = session.turns.filter((turn) => turn.user || turn.assistant).slice(-2).reverse()
      for (const turn of turns) primaryItems.push(toItem(session, turn, true))
    }
    const fallbackItems = []
    if (fallbackGlobal) {
      const primaryCount = Math.min(maxItems, primaryItems.length)
      const fallbackBudget = Math.min(
        maxItems - primaryCount,
        primaryCount === 0 ? maxItems : Math.min(2, maxItems),
      )
      const otherSessions = sessions
        .filter((session) => session.origin !== 'subagent')
        .filter((session) => !matchesProject(session, currentProject))
        .sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)))
      for (const session of otherSessions) {
        if (fallbackItems.length >= fallbackBudget) break
        const turns = session.turns.filter((turn) => turn.user || turn.assistant).slice(-2).reverse()
        for (const turn of turns) {
          if (fallbackItems.length >= fallbackBudget) break
          fallbackItems.push(toItem(session, turn, false))
        }
      }
    }
    const items = [...primaryItems.slice(0, maxItems)]
    for (const item of fallbackItems) {
      if (items.length >= maxItems) break
      items.push(item)
    }
    return {
      items,
      totalSessions: sessions.length,
      totalTurns: sessions.reduce((sum, session) => sum + (session.stats?.turns ?? session.turns.length), 0),
    }
  }
}
