import { existsSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { MemoryStore, SCOPES, KINDS } from './store.js'
import { HistoryIndex, scoreText } from './history.js'
import { importLegacyMemory } from './legacy.js'
import { renderSnapshot } from './snapshot.js'
import {
  normalizeProjectPath,
  sameProjectPath,
  truncateText,
} from './config.js'

const RECALL_SCOPES = new Set(['all', 'user', 'global', 'project', 'history'])
const LIST_SCOPES = new Set(['all', 'user', 'global', 'project'])

function clampInt(value, fallback, min, max) {
  const number = Number(value)
  if (!Number.isFinite(number)) return fallback
  return Math.max(min, Math.min(max, Math.trunc(number)))
}

function scopeDisplay(scope) {
  if (scope === 'user') return '用户档案'
  if (scope === 'global') return '全局长期记忆'
  if (scope === 'project') return '项目记忆'
  return '记忆'
}

function errorText(error) {
  return String(error?.message ?? error)
}

export class MemoryContinuumEngine {
  constructor(config, options = {}) {
    this.config = config
    this.logger = options.logger ?? null
    this.store = new MemoryStore(join(config.memoryDir, 'store.json'), {
      maxContentChars: config.maxContentChars,
      redactSecrets: config.redactSecrets,
      logger: this.logger,
    })
    this.history = new HistoryIndex(join(config.memoryDir, 'history.json'), {
      maxTurnChars: config.maxTurnChars,
      redactSecrets: config.redactSecrets,
      logger: this.logger,
    })
    this.persistence = null
  }

  initializeSync() {
    const summary = { legacy: null, sessions: null }
    if (this.config.autoImportSessions) {
      try {
        summary.sessions = this.history.syncFromDisk(this.config.sessionsDir, {
          force: false,
          maxFiles: this.config.maxSessionFiles,
          maxBytes: this.config.maxSessionBytes,
          maxTurnChars: this.config.maxTurnChars,
          redactSecrets: this.config.redactSecrets,
        })
      } catch (error) {
        summary.sessions = { found: false, error: errorText(error) }
        try { this.logger?.warn?.(`[memory-continuum] 启动时扫描旧会话失败：${errorText(error)}`) } catch { /* ignore */ }
      }
    }
    if (this.config.autoImportLegacy) {
      try {
        summary.legacy = this.importLegacy()
      } catch (error) {
        summary.legacy = { found: false, error: errorText(error) }
        try { this.logger?.warn?.(`[memory-continuum] 启动时导入旧版记忆失败：${errorText(error)}`) } catch { /* ignore */ }
      }
    }
    return summary
  }

  importLegacy() {
    const legacyDir = this.config.legacyMemoryDir
    const memoryDir = resolve(this.config.memoryDir)
    if (legacyDir && resolve(legacyDir) === memoryDir) {
      return { found: false, files: 0, entries: 0, imported: 0, duplicates: 0, skipped: 0, redacted: 0, unmatchedProjects: 0, errorCount: 0, errors: [], at: new Date().toISOString() }
    }
    const known = this.history.getKnownProjectPaths()
    if (existsSync(process.cwd())) known.push(process.cwd())
    return importLegacyMemory(this.store, {
      legacyDir,
      knownProjectPaths: known,
      dailyFiles: this.config.legacyDailyFiles,
      maxFileBytes: 4 * 1024 * 1024,
    })
  }

  ensureFresh() {
    if (!this.config.autoImportSessions) return
    try {
      this.history.syncFromDisk(this.config.sessionsDir, {
        force: false,
        throttleMs: this.config.refreshThrottleMs,
        maxFiles: this.config.maxSessionFiles,
        maxBytes: this.config.maxSessionBytes,
        maxTurnChars: this.config.maxTurnChars,
        redactSecrets: this.config.redactSecrets,
      })
    } catch {
      // A transient scan failure must never break prompt assembly.
    }
  }

  attachPersistence(service) {
    this.persistence = service
  }

  async syncFromService() {
    if (!this.persistence) {
      return { supported: false, listed: 0, parsed: 0, skipped: 0, failed: 0, removed: 0 }
    }
    try {
      return await this.history.syncFromService(this.persistence)
    } catch (error) {
      return { supported: true, listed: 0, parsed: 0, skipped: 0, failed: 1, removed: 0, error: errorText(error) }
    }
  }

  snapshot(agent) {
    this.ensureFresh()
    return renderSnapshot({
      config: this.config,
      store: this.store,
      history: this.history,
      agent,
    })
  }

  getStats() {
    return {
      memory: this.store.stats(),
      history: this.history.stats(),
      runtime: this.history.runtimeMeta(),
    }
  }

  remember(input, agent) {
    try {
      const scope = String(input?.scope ?? 'user')
      if (!SCOPES.includes(scope)) {
        return { ok: false, message: `未知记忆范围：${scope}`, id: '', scope: '', duplicate: false, redacted: false }
      }
      const origin = agent?.session?.header?.origin ?? 'root'
      if (origin === 'subagent' && scope !== 'project') {
        return {
          ok: false,
          message: '子代理不能写入用户档案或全局记忆；请改用 scope="project" 记录项目事实。',
          id: '',
          scope: '',
          duplicate: false,
          redacted: false,
        }
      }
      const content = typeof input?.content === 'string' ? input.content : ''
      if (content.trim().length === 0) {
        return { ok: false, message: '记忆内容不能为空。', id: '', scope: '', duplicate: false, redacted: false }
      }
      if (input?.kind !== undefined && !KINDS.includes(input.kind)) {
        return { ok: false, message: `未知记忆类型：${String(input.kind)}`, id: '', scope: '', duplicate: false, redacted: false }
      }
      let projectPath = null
      if (scope === 'project') {
        const rawProject = input?.project_path || agent?.session?.header?.cwd
        if (typeof rawProject !== 'string' || rawProject.trim().length === 0) {
          return { ok: false, message: 'project 范围的记忆需要当前会话工作目录或 project_path 参数。', id: '', scope: '', duplicate: false, redacted: false }
        }
        projectPath = normalizeProjectPath(rawProject)
        if (projectPath === null) {
          return { ok: false, message: '项目路径无效。', id: '', scope: '', duplicate: false, redacted: false }
        }
      }
      const sessionId = agent?.session?.id
      const result = this.store.add({
        content,
        scope,
        kind: input?.kind,
        projectPath,
        pinned: input?.pinned === true,
        source: {
          type: 'tool',
          ...(typeof sessionId === 'string' ? { sessionId } : {}),
        },
      })
      let message
      if (result.duplicate) {
        message = `已存在相同记忆（${result.id}），未重复创建。`
      } else {
        message = `已保存到${scopeDisplay(scope)}（${result.id}）。`
      }
      if (result.redacted) message += ' 已自动脱敏疑似密钥。'
      return {
        ok: true,
        message,
        id: result.id,
        scope: result.scope,
        duplicate: result.duplicate,
        redacted: result.redacted,
      }
    } catch (error) {
      return { ok: false, message: errorText(error), id: '', scope: '', duplicate: false, redacted: false }
    }
  }

  recall(input, agent) {
    try {
      const query = String(input?.query ?? '').trim()
      if (query.length === 0) {
        return { ok: false, message: 'query 不能为空；请提供要检索的关键词。', results: [] }
      }
      const scope = String(input?.scope ?? 'all')
      if (!RECALL_SCOPES.has(scope)) {
        return { ok: false, message: `未知检索范围：${scope}`, results: [] }
      }
      const limit = clampInt(input?.limit, 6, 1, 20)
      const includeArchived = input?.include_archived === true
      const currentProjectPath = normalizeProjectPath(agent?.session?.header?.cwd)
      if (scope === 'project' && currentProjectPath === null) {
        return { ok: false, message: '当前会话没有工作目录，无法限定项目；请改用 scope="all"。', results: [] }
      }
      const candidates = []
      if (scope !== 'history') {
        const stored = this.store.list({
          archived: includeArchived ? undefined : false,
          scope: scope === 'all' || scope === 'history' ? 'all' : scope,
          includeLogs: true,
        })
        for (const memory of stored) {
          if (scope === 'project' && !sameProjectPath(memory.projectPath, currentProjectPath)) continue
          let score = scoreText(`${memory.content}\n${memory.projectLabel ?? ''}\n${memory.kind}`, query)
          if (score <= 0) continue
          if (memory.scope === 'project' && currentProjectPath !== null && sameProjectPath(memory.projectPath, currentProjectPath)) score += 4
          if (memory.pinned) score += 2
          candidates.push({
            score,
            item: {
              type: 'memory',
              id: memory.id,
              scope: memory.scope,
              kind: memory.kind,
              date: String(memory.updatedAt ?? '').slice(0, 10),
              project: memory.projectLabel ?? '',
              text: truncateText(memory.content, 1200),
              source: String(memory.source?.type ?? 'tool'),
            },
          })
        }
      }
      if (scope === 'all' || scope === 'history' || scope === 'project') {
        const historyHits = this.history.search(query, {
          limit: Math.max(limit, scope === 'history' ? limit : Math.min(20, limit * 2)),
          currentProjectPath,
          onlyProjectPath: scope === 'project' ? currentProjectPath : null,
        })
        for (const hit of historyHits) {
          candidates.push({
            score: hit.score ?? 1,
            item: {
              type: 'history',
              id: hit.id,
              scope: 'history',
              kind: 'history',
              date: String(hit.date ?? '').slice(0, 10),
              project: hit.project ?? '',
              text: truncateText(hit.text ?? '', 1200),
              source: 'session',
              sessionId: hit.sessionId,
              title: hit.title ?? '',
            },
          })
        }
      }
      candidates.sort((a, b) => b.score - a.score)
      const results = candidates.slice(0, limit).map((candidate) => candidate.item)
      const message = results.length > 0
        ? `找到 ${results.length} 条相关记忆/旧会话片段。`
        : '没有找到匹配的记忆或旧会话片段；可换用更短的关键词或 scope="all"。'
      return { ok: true, message, results }
    } catch (error) {
      return { ok: false, message: errorText(error), results: [] }
    }
  }

  listMemories(input, agent) {
    try {
      const scope = String(input?.scope ?? 'all')
      if (!LIST_SCOPES.has(scope)) {
        return { ok: false, message: `未知记忆范围：${scope}`, memories: [], stats: this.getStats() }
      }
      const includeArchived = input?.include_archived === true
      const includeLogs = input?.include_logs === true
      const limit = clampInt(input?.limit, 20, 1, 100)
      const query = String(input?.query ?? '').trim()
      const currentProjectPath = normalizeProjectPath(agent?.session?.header?.cwd)
      const filters = {
        archived: includeArchived ? undefined : false,
        scope,
        includeLogs,
        query,
      }
      if (scope === 'project' && currentProjectPath !== null) filters.projectPath = currentProjectPath
      const allMatching = this.store.list(filters)
      const memories = allMatching.slice(0, limit).map((memory) => ({
        id: memory.id,
        scope: memory.scope,
        kind: memory.kind,
        content: memory.content,
        project: memory.projectLabel ?? '',
        createdAt: memory.createdAt,
        updatedAt: memory.updatedAt,
        archived: memory.archived === true,
        source: String(memory.source?.type ?? 'tool'),
      }))
      let message = `列出 ${memories.length} 条（共 ${allMatching.length} 条符合条件）。`
      if (scope === 'project' && currentProjectPath === null) {
        message += ' 当前会话没有工作目录，故列出全部项目记忆。'
      }
      return { ok: true, message, memories, stats: this.getStats() }
    } catch (error) {
      return { ok: false, message: errorText(error), memories: [], stats: this.getStats() }
    }
  }

  forget(input) {
    try {
      const wanted = String(input?.id ?? '').trim()
      if (wanted.length === 0) {
        return { ok: false, message: 'id 不能为空。', id: '', archived: false, restored: false }
      }
      const matches = this.store.find(wanted)
      if (matches.length === 0) {
        return { ok: false, message: `未找到记忆：${wanted}`, id: '', archived: false, restored: false }
      }
      if (matches.length > 1) {
        return {
          ok: false,
          message: `id 前缀匹配多条记忆（${matches.map((m) => m.id).join('、')}），请提供完整 id。`,
          id: '',
          archived: false,
          restored: false,
        }
      }
      const target = matches[0]
      const restore = input?.restore === true
      const result = this.store.setArchived(target.id, !restore)
      if (!result.ok) {
        return { ok: false, message: `未找到记忆：${target.id}`, id: target.id, archived: false, restored: false }
      }
      const message = restore
        ? `已恢复记忆 ${target.id}。`
        : `已归档记忆 ${target.id}（不再自动注入，可随时 restore）。`
      return { ok: true, message, id: target.id, archived: result.archived, restored: restore }
    } catch (error) {
      return { ok: false, message: errorText(error), id: '', archived: false, restored: false }
    }
  }

  async importAll(input = {}) {
    const wantLegacy = input?.legacy !== false
    const wantSessions = input?.sessions !== false
    const force = input?.force !== false
    let legacy = {}
    let disk = {}
    let service = {}
    const failures = []
    if (wantLegacy) {
      try {
        legacy = this.importLegacy()
      } catch (error) {
        failures.push(`legacy: ${errorText(error)}`)
        legacy = { found: false, imported: 0, error: errorText(error) }
      }
    }
    if (wantSessions) {
      try {
        disk = this.history.syncFromDisk(this.config.sessionsDir, {
          force,
          maxFiles: this.config.maxSessionFiles,
          maxBytes: this.config.maxSessionBytes,
          maxTurnChars: this.config.maxTurnChars,
          redactSecrets: this.config.redactSecrets,
        })
      } catch (error) {
        failures.push(`sessions: ${errorText(error)}`)
        disk = { found: false, error: errorText(error) }
      }
      service = await this.syncFromService()
    }
    const stats = this.getStats()
    const imported = Number(legacy.imported) || 0
    const parsed = Number(disk.parsed) || 0
    const message = `扫描完成：旧版记忆新增 ${imported} 条，旧会话新解析 ${parsed} 个；当前索引 ${stats.history.sessions} 个历史会话 / ${stats.history.turns} 轮对话，长期记忆 ${stats.memory.activeCurated} 条生效。`
    return {
      ok: failures.length === 0,
      message: failures.length === 0 ? message : `${message} 部分步骤失败：${failures.join('；')}`,
      legacy,
      sessions: { disk, service },
      stats,
    }
  }

  async stateForUi(params = {}) {
    this.ensureFresh()
    const query = String(params.query ?? '').trim()
    const rawScope = String(params.scope ?? 'all')
    const scope = RECALL_SCOPES.has(rawScope) ? rawScope : 'all'
    const archived = params.archived === true || params.archived === '1' || params.archived === 'true'
    let memories = []
    let historyItems = []
    if (scope !== 'history') {
      const stored = this.store.list({
        archived,
        scope: scope === 'all' ? 'all' : scope,
        query,
        includeLogs: true,
        limit: 200,
      })
      memories = stored.map((memory) => ({
        id: memory.id,
        scope: memory.scope,
        kind: memory.kind,
        content: memory.content,
        project: memory.projectLabel ?? '',
        date: String(memory.createdAt ?? '').slice(0, 10),
        createdAt: memory.createdAt,
        updatedAt: memory.updatedAt,
        archived: memory.archived === true,
        pinned: memory.pinned === true,
        source: String(memory.source?.type ?? 'tool'),
      }))
    }
    if (scope === 'all' || scope === 'history') {
      if (query.length > 0) {
        const hits = this.history.search(query, { limit: 12 })
        historyItems = hits.map((hit) => ({
          id: hit.id,
          sessionId: hit.sessionId,
          title: hit.title,
          date: hit.date,
          project: hit.project ?? '',
          user: truncateText(hit.user ?? '', 700),
          assistant: truncateText(hit.assistant ?? '', 700),
        }))
      } else {
        historyItems = this.history.recent(12).map((hit) => ({
          id: hit.id,
          sessionId: hit.sessionId,
          title: hit.title,
          date: hit.date,
          project: hit.project ?? '',
          user: truncateText(hit.user ?? '', 700),
          assistant: truncateText(hit.assistant ?? '', 700),
        }))
      }
    }
    let legacyImport = null
    try { legacyImport = this.store.getMeta('legacyImport', null) } catch { legacyImport = null }
    return {
      ok: true,
      stats: this.getStats(),
      memories,
      history: historyItems,
      legacyImport,
      meta: {
        memoryDirName: 'memory-continuum',
        legacyFound: Boolean(legacyImport?.found),
        history: this.history.runtimeMeta(),
        pluginVersion: '0.1.0',
      },
    }
  }
}
