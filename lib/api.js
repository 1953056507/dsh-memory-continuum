const MAX_BODY_BYTES = 64 * 1024

function sendJson(res, status, payload, extraHeaders = {}) {
  if (res.writableEnded) return
  const body = JSON.stringify(payload)
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'content-length': Buffer.byteLength(body),
    'cache-control': 'no-store',
    'x-content-type-options': 'nosniff',
    ...extraHeaders,
  })
  res.end(body)
}

function readJsonBody(req, limit = MAX_BODY_BYTES) {
  return new Promise((resolve, reject) => {
    const headerLength = Number(req.headers?.['content-length'])
    if (Number.isFinite(headerLength) && headerLength > limit) {
      const error = new Error('request body too large')
      error.statusCode = 413
      reject(error)
      return
    }
    const chunks = []
    let total = 0
    let settled = false
    const fail = (error) => {
      if (settled) return
      settled = true
      reject(error)
    }
    req.on('data', (chunk) => {
      if (settled) return
      const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
      total += buffer.length
      if (total > limit) {
        const error = new Error('request body too large')
        error.statusCode = 413
        fail(error)
        return
      }
      chunks.push(buffer)
    })
    req.on('error', (error) => fail(error))
    req.on('end', () => {
      if (settled) return
      settled = true
      const text = Buffer.concat(chunks).toString('utf8').trim()
      if (text.length === 0) {
        resolve({})
        return
      }
      try {
        const parsed = JSON.parse(text)
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
          const error = new Error('JSON body must be an object')
          error.statusCode = 400
          reject(error)
          return
        }
        resolve(parsed)
      } catch {
        const error = new Error('invalid JSON body')
        error.statusCode = 400
        reject(error)
      }
    })
  })
}

export const API_PATHS = Object.freeze({
  state: '/memory-continuum/api/state',
  import: '/memory-continuum/api/import',
  memory: '/memory-continuum/api/memory',
  extract: '/memory-continuum/api/extract',
  syncConfig: '/memory-continuum/api/sync/config',
  sync: '/memory-continuum/api/sync',
})

/**
 * HTTP adapter for the Plugins-page tab. DSH's host webserver passes normal
 * Node request/response objects. The plugin never trusts a request body as a
 * command, enforces its own method/size limits, and has no cross-origin CORS
 * allowance. Access is protected by DSH's existing browser admission fence.
 */
export function createHttpHandler(engine) {
  const logger = engine.logger
  return async function memoryContinuumHttp(req, res) {
    let url
    try {
      url = new URL(req.url ?? '/', 'http://127.0.0.1')
    } catch {
      sendJson(res, 400, { ok: false, message: 'invalid request URL' })
      return
    }
    const method = String(req.method ?? 'GET').toUpperCase()
    try {
      if (url.pathname === API_PATHS.state) {
        if (method !== 'GET') {
          sendJson(res, 405, { ok: false, message: 'method not allowed' }, { allow: 'GET' })
          return
        }
        const payload = await engine.stateForUi({
          query: url.searchParams.get('query') ?? '',
          scope: url.searchParams.get('scope') ?? 'all',
          archived: url.searchParams.get('archived') === '1',
        })
        sendJson(res, 200, payload)
        return
      }
      if (url.pathname === API_PATHS.import) {
        if (method !== 'POST') {
          sendJson(res, 405, { ok: false, message: 'method not allowed' }, { allow: 'POST' })
          return
        }
        const body = await readJsonBody(req)
        const payload = await engine.importAll({
          legacy: body.legacy !== false,
          sessions: body.sessions !== false,
          force: body.force !== false,
        })
        sendJson(res, 200, payload)
        return
      }
      if (url.pathname === API_PATHS.memory) {
        if (method !== 'POST') {
          sendJson(res, 405, { ok: false, message: 'method not allowed' }, { allow: 'POST' })
          return
        }
        const body = await readJsonBody(req)
        const id = typeof body.id === 'string' ? body.id.trim() : ''
        const action = body.action
        if (id.length === 0) {
          sendJson(res, 400, { ok: false, message: 'id is required' })
          return
        }
        if (action !== 'archive' && action !== 'restore') {
          sendJson(res, 400, { ok: false, message: 'action must be archive or restore' })
          return
        }
        const result = engine.forget({ id, restore: action === 'restore' })
        if (!result.ok) {
          const status = result.message.includes('多条') ? 409 : (result.message.includes('未找到') ? 404 : 400)
          sendJson(res, status, result)
          return
        }
        sendJson(res, 200, result)
        return
      }
      if (url.pathname === API_PATHS.extract) {
        if (method !== 'POST') {
          sendJson(res, 405, { ok: false, message: 'method not allowed' }, { allow: 'POST' })
          return
        }
        const extraction = engine.extractMemoriesFromHistory({ source: 'manual' })
        const message = extraction.added > 0
          ? `已扫描 ${extraction.sessions} 个历史会话，提炼新增 ${extraction.added} 条长期记忆（重复 ${extraction.duplicates} 条已跳过）。`
          : `已扫描 ${extraction.sessions} 个历史会话，没有发现新的可提炼长期记忆（重复 ${extraction.duplicates} 条已跳过）。`
        sendJson(res, 200, {
          ok: true,
          message,
          extraction,
          stats: engine.getStats(),
        })
        return
      }
      if (url.pathname === API_PATHS.syncConfig) {
        if (method !== 'POST') {
          sendJson(res, 405, { ok: false, message: 'method not allowed' }, { allow: 'POST' })
          return
        }
        const body = await readJsonBody(req)
        const alias = {
          provider: 'syncProvider',
          directory: 'syncDirectory',
          remote: 'syncRemote',
          branch: 'syncBranch',
          user: 'syncUser',
          global: 'syncGlobal',
          projects: 'syncProjects',
          projectHistory: 'syncProjectHistory',
          logs: 'syncLogs',
          onStart: 'syncOnStart',
        }
        const patch = {}
        for (const [key, value] of Object.entries(body)) {
          const target = alias[key] ?? (key.startsWith('sync') ? key : null)
          if (target === null) {
            sendJson(res, 400, { ok: false, message: `unknown sync setting: ${key}` })
            return
          }
          patch[target] = value
        }
        try {
          engine.updateSyncSettings(patch)
        } catch (error) {
          sendJson(res, 400, { ok: false, message: String(error?.message ?? error) })
          return
        }
        sendJson(res, 200, { ok: true, message: '云同步设置已保存。', sync: engine.getSyncStatus() })
        return
      }
      if (url.pathname === API_PATHS.sync) {
        if (method !== 'POST') {
          sendJson(res, 405, { ok: false, message: 'method not allowed' }, { allow: 'POST' })
          return
        }
        const body = await readJsonBody(req)
        const mode = body.mode === undefined ? 'sync' : body.mode
        if (mode !== 'pull' && mode !== 'sync') {
          sendJson(res, 400, { ok: false, message: 'mode must be "pull" or "sync"' })
          return
        }
        try {
          const summary = await engine.syncNow(mode)
          sendJson(res, 200, { ok: true, message: summary.message, summary, sync: engine.getSyncStatus() })
        } catch (error) {
          sendJson(res, 400, {
            ok: false,
            message: String(error?.message ?? error),
            sync: engine.getSyncStatus(),
          })
        }
        return
      }
      sendJson(res, 404, { ok: false, message: 'not found' })
    } catch (error) {
      const status = Number.isInteger(error?.statusCode) ? error.statusCode : 500
      if (status >= 500) {
        try { logger?.error?.(`[memory-continuum] API error: ${String(error?.message ?? error)}`) } catch { /* ignore */ }
      }
      sendJson(res, status, {
        ok: false,
        message: status === 413 ? 'request body too large' : (status === 400 ? String(error?.message ?? 'bad request') : 'internal error'),
      })
    }
  }
}
