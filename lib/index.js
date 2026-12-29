import { resolveConfig, DEFAULTS } from './config.js'
import { MemoryContinuumEngine } from './engine.js'
import { createTools } from './tools.js'
import { API_PATHS, createHttpHandler } from './api.js'

export { DEFAULTS, resolveConfig } from './config.js'
export { MemoryStore } from './store.js'
export { HistoryIndex, parseSessionRecords } from './history.js'
export { renderSnapshot } from './snapshot.js'

export const name = 'memory-continuum'
export const inject = ['tools', 'systemPrompt']

function writeLog(ctx, level, message) {
  try {
    const logger = ctx?.logger
    if (logger && typeof logger[level] === 'function') logger[level](message)
    else if (level === 'error') console.error(message)
    else if (level === 'warn') console.warn(message)
  } catch {
    // Logging must never affect plugin activation or a tool call.
  }
}

export function apply(ctx, rawConfig = {}) {
  const config = resolveConfig(rawConfig)
  const logger = {
    info: (message) => writeLog(ctx, 'info', message),
    warn: (message) => writeLog(ctx, 'warn', message),
    error: (message) => writeLog(ctx, 'error', message),
  }
  const engine = new MemoryContinuumEngine(config, { logger })

  // Synchronous first pass: existing legacy memories and old sessions are
  // indexed before the first prompt is assembled. All subsequent passes are
  // incremental and cheap.
  let startup = { legacy: null, sessions: null }
  try {
    startup = engine.initializeSync()
  } catch (error) {
    writeLog(ctx, 'warn', `[memory-continuum] 初始化扫描失败：${String(error?.message ?? error)}`)
  }
  try {
    const memory = engine.store.stats()
    const history = engine.history.stats()
    writeLog(
      ctx,
      'info',
      `[memory-continuum] 已就绪：长期记忆 ${memory.activeCurated} 条生效 / ${memory.archived} 条归档；旧会话 ${history.sessions} 个 / ${history.turns} 轮；旧版记忆本次新增 ${startup.legacy?.imported ?? 0} 条。`,
    )
  } catch {
    // Diagnostics only.
  }

  if (config.injectMemory) {
    ctx.effect(() => {
      try {
        return ctx.systemPrompt.context({
          name: 'memory-continuum:snapshot',
          order: config.snapshotOrder,
          interpolate: false,
          text: (context) => {
            try {
              return engine.snapshot(context?.agent)
            } catch (error) {
              writeLog(ctx, 'warn', `[memory-continuum] 生成记忆快照失败：${String(error?.message ?? error)}`)
              return ''
            }
          },
        })
      } catch (error) {
        writeLog(ctx, 'warn', `[memory-continuum] 注册记忆快照失败：${String(error?.message ?? error)}`)
        return () => {}
      }
    }, 'memory-continuum: snapshot')
  }

  for (const tool of createTools(engine)) {
    ctx.effect(() => ctx.tools.register(tool), `memory-continuum: ${tool.name}`)
  }

  // The browser surface is optional: headless/TUI profiles still get tools
  // and prompt injection even when no webServer service exists.
  ctx.inject(['webServer'], (webCtx) => {
    webCtx.effect(() => {
      const handler = createHttpHandler(engine)
      const disposers = []
      try {
        for (const path of Object.values(API_PATHS)) {
          disposers.push(webCtx.webServer.register({ kind: 'exact', path, handler }))
        }
      } catch (error) {
        for (const dispose of disposers) {
          try { dispose?.() } catch { /* ignore */ }
        }
        throw error
      }
      return () => {
        for (const dispose of disposers) {
          try { dispose?.() } catch { /* ignore */ }
        }
      }
    }, 'memory-continuum: http routes')
  })

  // Optional non-disk catch-up for persistence backends other than JSONL.
  // The default JSONL backend is already covered by the synchronous disk scan.
  ctx.inject(['sessionPersistence'], (serviceCtx) => {
    try {
      engine.attachPersistence(serviceCtx.sessionPersistence)
    } catch {
      return
    }
    serviceCtx.effect(() => {
      let cancelled = false
      queueMicrotask(() => {
        if (cancelled) return
        void engine.syncFromService().then((summary) => {
          if (cancelled || !summary || summary.supported === false) return
          if ((summary.parsed ?? 0) > 0 || (summary.removed ?? 0) > 0) {
            writeLog(ctx, 'info', `[memory-continuum] 持久化服务补充索引：新增 ${summary.parsed ?? 0} 个会话，移除 ${summary.removed ?? 0} 个过期索引。`)
          }
        }).catch((error) => {
          writeLog(ctx, 'warn', `[memory-continuum] 持久化服务补充索引失败：${String(error?.message ?? error)}`)
        })
      })
      return () => { cancelled = true }
    }, 'memory-continuum: persistence catch-up')
  })

  // Once cloud sync is configured, optionally pull the compact project memory
  // pack in the background on startup. It is read-only toward the remote in
  // this mode; pushing stays an explicit user action (or UI "sync" button).
  ctx.effect(() => {
    let cancelled = false
    try {
      const sync = engine.getSyncStatus()
      if (sync.syncOnStart && sync.configured) {
        queueMicrotask(() => {
          if (cancelled) return
          void engine.syncNow('pull').then((summary) => {
            if (cancelled || !summary) return
            writeLog(ctx, 'info', `[memory-continuum] 启动云同步：${summary.message}`)
          }).catch((error) => {
            if (cancelled) return
            writeLog(ctx, 'warn', `[memory-continuum] 启动云同步失败：${String(error?.message ?? error)}`)
          })
        })
      }
    } catch {
      // Sync is optional; misconfiguration must not block plugin startup.
    }
    return () => { cancelled = true }
  }, 'memory-continuum: startup sync')
}
