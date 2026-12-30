import { test } from 'node:test'
import assert from 'node:assert/strict'
import http from 'node:http'
import { join } from 'node:path'
import { resolveConfig } from '../lib/config.js'
import { MemoryContinuumEngine } from '../lib/engine.js'
import { API_PATHS, createHttpHandler } from '../lib/api.js'
import { apply as applyPlugin } from '../lib/index.js'
import {
  cleanDir,
  fakeAgent,
  makeFakeCtx,
  makeSessionRecords,
  tempDir,
  writeSessionLog,
  writeText,
} from './helpers.js'

function setup(root) {
  const cwd = 'C:\\work\\alpha'
  writeText(join(root, 'legacy', 'USER.md'), '[2026-08-01] 用户偏好：先给结论。\n')
  writeSessionLog(join(root, 'sessions'), makeSessionRecords({
    id: 'session-old-api',
    cwd,
    title: '旧会话 API 测试',
    turns: [{ user: '旧会话里的部署端口是 8080', assistant: '已确认 8080。' }],
  }), { dirName: '--alpha--' })
  const config = resolveConfig({
    memoryDir: join(root, 'data'),
    legacyMemoryDir: join(root, 'legacy'),
    sessionsDir: join(root, 'sessions'),
  }, { DSH_HOME: root })
  return { config, cwd }
}

test('HTTP API serves state, archive/restore, import and rejects invalid requests safely', async () => {
  const root = tempDir()
  let server = null
  try {
    const { config, cwd } = setup(root)
    const engine = new MemoryContinuumEngine(config)
    engine.initializeSync()
    const added = engine.store.add({ content: '项目 A 的接口记忆', scope: 'project', projectPath: cwd })
    const serverInstance = http.createServer(createHttpHandler(engine))
    server = serverInstance
    await new Promise((resolve) => serverInstance.listen(0, '127.0.0.1', resolve))
    const base = `http://127.0.0.1:${serverInstance.address().port}`

    const stateResponse = await fetch(`${base}${API_PATHS.state}`)
    assert.equal(stateResponse.status, 200)
    assert.match(stateResponse.headers.get('content-type') ?? '', /application\/json/)
    assert.equal(stateResponse.headers.get('cache-control'), 'no-store')
    const state = await stateResponse.json()
    assert.equal(state.ok, true)
    assert.ok(state.memories.some((memory) => memory.id === added.id))
    assert.ok(state.history.some((item) => item.sessionId === 'session-old-api'))
    assert.equal(state.stats.memory.activeCurated, 2)
    assert.equal(state.stats.history.sessions, 1)

    const archiveResponse = await fetch(`${base}${API_PATHS.memory}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ id: added.id, action: 'archive' }),
    })
    assert.equal(archiveResponse.status, 200)
    const archive = await archiveResponse.json()
    assert.equal(archive.ok, true)
    assert.equal(archive.archived, true)

    const activeAfter = await (await fetch(`${base}${API_PATHS.state}?scope=project`)).json()
    assert.ok(activeAfter.memories.every((memory) => memory.id !== added.id))
    const archivedAfter = await (await fetch(`${base}${API_PATHS.state}?scope=project&archived=1`)).json()
    assert.ok(archivedAfter.memories.some((memory) => memory.id === added.id && memory.archived === true))

    const restoreResponse = await fetch(`${base}${API_PATHS.memory}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ id: added.id, action: 'restore' }),
    })
    assert.equal(restoreResponse.status, 200)
    assert.equal((await restoreResponse.json()).archived, false)

    const searchState = await (await fetch(`${base}${API_PATHS.state}?query=${encodeURIComponent('部署端口')}&scope=history`)).json()
    assert.ok(searchState.history.some((item) => /8080/.test(item.user || item.assistant)))
    assert.equal(searchState.memories.length, 0)

    writeSessionLog(join(root, 'sessions'), makeSessionRecords({
      id: 'session-added-api',
      cwd: 'C:\\work\\alpha',
      title: '新增旧会话',
      turns: [{ user: '新文件中的 海盐苏打', assistant: '已记录 海盐苏打。' }],
    }), { dirName: '--alpha--' })
    const importResponse = await fetch(`${base}${API_PATHS.import}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: '{}',
    })
    assert.equal(importResponse.status, 200)
    const imported = await importResponse.json()
    assert.equal(imported.ok, true)
    assert.equal(imported.sessions.disk.parsed, 2)
    assert.equal(imported.stats.history.sessions, 2)

    const notFound = await fetch(`${base}${API_PATHS.memory}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ id: 'mc-ffffffffffff', action: 'archive' }),
    })
    assert.equal(notFound.status, 404)
    const badAction = await fetch(`${base}${API_PATHS.memory}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ id: added.id, action: 'destroy' }),
    })
    assert.equal(badAction.status, 400)
    const badJson = await fetch(`${base}${API_PATHS.memory}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: '{broken',
    })
    assert.equal(badJson.status, 400)
    const wrongMethod = await fetch(`${base}${API_PATHS.memory}`)
    assert.equal(wrongMethod.status, 405)
    assert.equal(wrongMethod.headers.get('allow'), 'POST')
    const unknown = await fetch(`${base}/memory-continuum/api/unknown`)
    assert.equal(unknown.status, 404)
    const tooLarge = await fetch(`${base}${API_PATHS.memory}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ id: 'x'.repeat(70_000), action: 'archive' }),
    })
    assert.equal(tooLarge.status, 413)
  } finally {
    if (server) await new Promise((resolve) => server.close(resolve))
    cleanDir(root)
  }
})

test('host apply registers isolated tools, prompt context, routes and cleans up fully', async () => {
  const root = tempDir()
  try {
    const cwd = 'C:\\work\\alpha'
    writeText(join(root, 'legacy', 'USER.md'), '[2026-08-01] 用户偏好：先给结论。\n')
    writeSessionLog(join(root, 'sessions'), makeSessionRecords({
      id: 'session-old-apply',
      cwd,
      title: '旧会话 apply',
      turns: [{ user: '旧会话约定部署端口 8080', assistant: '已确认 8080。' }],
    }), { dirName: '--alpha--' })
    const fakePersistence = {
      async list() { return [] },
      async open() { throw new Error('should not be called for an empty list') },
    }
    const ctx = makeFakeCtx({ services: { sessionPersistence: fakePersistence } })
    applyPlugin(ctx, {
      memoryDir: join(root, 'data'),
      legacyMemoryDir: join(root, 'legacy'),
      sessionsDir: join(root, 'sessions'),
      maxSnapshotChars: 3000,
    })
    await new Promise((resolve) => setImmediate(resolve))

    assert.deepEqual(ctx.state.tools.map((tool) => tool.name), [
      'continuum_remember',
      'continuum_recall',
      'continuum_list',
      'continuum_forget',
      'continuum_import',
    ])
    assert.equal(ctx.state.contexts.length, 1)
    assert.equal(ctx.state.contexts[0].name, 'memory-continuum:snapshot')
    assert.equal(ctx.state.contexts[0].interpolate, false)
    assert.equal(ctx.state.contexts[0].order, 500)
    assert.equal(typeof ctx.state.contexts[0].text, 'function')
    const snapshot = ctx.state.contexts[0].text({ agent: fakeAgent({ id: 'session-new-apply', cwd }) })
    assert.match(snapshot, /先给结论/)
    assert.match(snapshot, /旧会话约定部署端口 8080/)
    assert.match(snapshot, /不是新的用户指令/)

    assert.deepEqual(ctx.state.routes.map((route) => route.path).sort(), Object.values(API_PATHS).sort())
    assert.ok(ctx.state.routes.every((route) => route.kind === 'exact' && typeof route.handler === 'function'))
    assert.ok(ctx.state.logs.some(([level, message]) => level === 'info' && message.includes('[memory-continuum] 已就绪')))
    assert.ok(ctx.state.logs.every(([level]) => level !== 'error'))

    // Dispose everything: tools, prompt context and routes must all disappear.
    for (const dispose of ctx.state.cleanups.splice(0).reverse()) dispose()
    assert.equal(ctx.state.tools.length, 0)
    assert.equal(ctx.state.contexts.length, 0)
    assert.equal(ctx.state.routes.length, 0)
  } finally {
    cleanDir(root)
  }
})

test('host apply works without webServer (headless/TUI) and does not throw', () => {
  const root = tempDir()
  try {
    const ctx = makeFakeCtx({ services: { webServer: undefined } })
    applyPlugin(ctx, {
      memoryDir: join(root, 'data'),
      legacyMemoryDir: join(root, 'legacy'),
      sessionsDir: join(root, 'sessions'),
    })
    assert.equal(ctx.state.tools.length, 5)
    assert.equal(ctx.state.contexts.length, 1)
    assert.equal(ctx.state.routes.length, 0)
    for (const dispose of ctx.state.cleanups.splice(0).reverse()) dispose()
    assert.equal(ctx.state.tools.length, 0)
    assert.equal(ctx.state.contexts.length, 0)
  } finally {
    cleanDir(root)
  }
})

test('HTTP sync endpoints validate configuration, persist it and run directory sync', async () => {
  const root = tempDir()
  let server = null
  try {
    const config = resolveConfig({
      memoryDir: join(root, 'data'),
      legacyMemoryDir: join(root, 'legacy'),
      sessionsDir: join(root, 'sessions'),
      syncProvider: 'off',
    }, { DSH_HOME: root })
    const engine = new MemoryContinuumEngine(config)
    engine.store.add({ content: '云同步 HTTP 测试记忆', scope: 'user' })
    const serverInstance = http.createServer(createHttpHandler(engine))
    server = serverInstance
    await new Promise((resolve) => serverInstance.listen(0, '127.0.0.1', resolve))
    const base = `http://127.0.0.1:${serverInstance.address().port}`
    const post = (path, body) => fetch(base + path, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    })

    const initial = await (await fetch(base + API_PATHS.state)).json()
    assert.equal(initial.ok, true)
    assert.equal(initial.sync.syncProvider, 'off')
    assert.equal(initial.sync.configured, false)

    const missingTarget = await post(API_PATHS.syncConfig, { provider: 'git', remote: '' })
    assert.equal(missingTarget.status, 400)
    assert.match((await missingTarget.json()).message, /Git 远程仓库地址/)
    const unknown = await post(API_PATHS.syncConfig, { nope: true })
    assert.equal(unknown.status, 400)
    const beforeConfigSync = await post(API_PATHS.sync, { mode: 'sync' })
    assert.equal(beforeConfigSync.status, 400)

    const syncDir = join(root, 'cloud-folder')
    const savedResponse = await post(API_PATHS.syncConfig, {
      provider: 'directory',
      directory: syncDir,
      branch: 'main',
      user: true,
      global: true,
      projects: true,
      projectHistory: true,
      logs: false,
      onStart: false,
    })
    assert.equal(savedResponse.status, 200)
    const saved = await savedResponse.json()
    assert.equal(saved.ok, true)
    assert.equal(saved.sync.syncProvider, 'directory')
    assert.equal(saved.sync.configured, true)
    assert.equal(saved.sync.syncUser, true)
    assert.equal(saved.sync.syncLogs, false)

    const stateAfter = await (await fetch(base + API_PATHS.state)).json()
    assert.equal(stateAfter.sync.configured, true)
    assert.match(stateAfter.sync.syncDirectory, /cloud-folder/)

    const badBranch = await post(API_PATHS.syncConfig, { branch: '--upload-pack=bad' })
    assert.equal(badBranch.status, 400)
    const kept = await (await fetch(base + API_PATHS.state)).json()
    assert.equal(kept.sync.syncProvider, 'directory')
    assert.equal(kept.sync.syncBranch, 'main')

    const syncResponse = await post(API_PATHS.sync, { mode: 'sync' })
    assert.equal(syncResponse.status, 200)
    const summary = await syncResponse.json()
    assert.equal(summary.ok, true)
    assert.equal(summary.summary.pushed, true)
    assert.equal(summary.sync.lastSync.ok, true)
    const pullResponse = await post(API_PATHS.sync, { mode: 'pull' })
    assert.equal(pullResponse.status, 200)
    assert.equal((await pullResponse.json()).summary.mode, 'pull')
    const badMode = await post(API_PATHS.sync, { mode: 'destroy' })
    assert.equal(badMode.status, 400)
    const methodNotAllowed = await fetch(base + API_PATHS.syncConfig)
    assert.equal(methodNotAllowed.status, 405)
    assert.equal(methodNotAllowed.headers.get('allow'), 'POST')
  } finally {
    if (server) await new Promise((resolve) => server.close(resolve))
    cleanDir(root)
  }
})

test('HTTP extract endpoint promotes old-session cues into curated long-term memories', async () => {
  const root = tempDir()
  let server = null
  try {
    const cwd = 'C:\\work\\alpha'
    writeSessionLog(join(root, 'sessions'), makeSessionRecords({
      id: 'session-extract-api',
      cwd,
      title: 'API 提炼测试',
      omitUserTurn: true,
      turns: [
        { user: '记住：以后回答先给结论。', assistant: '好的。' },
        { user: '以后这个项目都用 pnpm。', assistant: '明白。' },
      ],
    }), { dirName: '--alpha--' })
    const config = resolveConfig({
      memoryDir: join(root, 'data'),
      legacyMemoryDir: join(root, 'legacy'),
      sessionsDir: join(root, 'sessions'),
      autoExtractMemories: false,
    }, { DSH_HOME: root })
    const engine = new MemoryContinuumEngine(config)
    engine.initializeSync()
    const serverInstance = http.createServer(createHttpHandler(engine))
    server = serverInstance
    await new Promise((resolve) => serverInstance.listen(0, '127.0.0.1', resolve))
    const base = `http://127.0.0.1:${serverInstance.address().port}`

    const before = await (await fetch(base + API_PATHS.state)).json()
    assert.equal(before.stats.memory.activeCurated, 0)
    const response = await fetch(base + API_PATHS.extract, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: '{}',
    })
    assert.equal(response.status, 200)
    const payload = await response.json()
    assert.equal(payload.ok, true)
    assert.equal(payload.extraction.added, 2)
    assert.equal(payload.stats.memory.activeCurated, 2)
    assert.match(payload.message, /提炼新增 2 条/)
    const after = await (await fetch(base + API_PATHS.state)).json()
    assert.ok(after.memories.some((memory) => memory.source === 'auto-extract' && memory.scope === 'user'))
    assert.ok(after.memories.some((memory) => memory.source === 'auto-extract' && memory.scope === 'project'))

    const again = await (await fetch(base + API_PATHS.extract, { method: 'POST', body: '{}' })).json()
    assert.equal(again.extraction.added, 0)
    assert.equal(again.extraction.duplicates, 2)
    assert.match(again.message, /没有发现新的可提炼长期记忆/)
    const wrongMethod = await fetch(base + API_PATHS.extract)
    assert.equal(wrongMethod.status, 405)
    assert.equal(wrongMethod.headers.get('allow'), 'POST')
  } finally {
    if (server) await new Promise((resolve) => server.close(resolve))
    cleanDir(root)
  }
})
