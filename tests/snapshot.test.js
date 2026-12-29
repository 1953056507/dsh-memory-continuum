import { test } from 'node:test'
import assert from 'node:assert/strict'
import { rmSync } from 'node:fs'
import { join } from 'node:path'
import { resolveConfig, legacyProjectHash } from '../lib/config.js'
import { MemoryContinuumEngine } from '../lib/engine.js'
import {
  cleanDir,
  fakeAgent,
  makeSessionRecords,
  tempDir,
  writeSessionLog,
  writeText,
} from './helpers.js'

function makeEngine(root, overrides = {}) {
  const config = resolveConfig({
    memoryDir: join(root, 'data'),
    legacyMemoryDir: join(root, 'legacy'),
    sessionsDir: join(root, 'sessions'),
    maxSnapshotChars: 7000,
    maxHistoryItems: 4,
    ...overrides,
  }, { DSH_HOME: root })
  return new MemoryContinuumEngine(config)
}

function seedOldData(root) {
  const cwdA = 'C:\\work\\alpha'
  const cwdB = 'D:\\work\\beta'
  const legacy = join(root, 'legacy')
  writeText(join(legacy, 'USER.md'), '[2026-08-01] 用户偏好：回答先给结论。\n')
  writeText(join(legacy, 'MEMORY.md'), '[2026-08-02] 全局事实：测试环境编号 77。\n')
  writeText(join(legacy, 'projects', legacyProjectHash(cwdA), 'KEY.md'), '[2026-08-03] 项目 A 决策：数据库使用 SQLite。\n')
  writeText(join(legacy, 'projects', legacyProjectHash(cwdB), 'KEY.md'), '[2026-08-04] 项目 B 专属秘密决策：不应出现在 A 会话。\n')
  const sessions = join(root, 'sessions')
  const oldA = writeSessionLog(sessions, makeSessionRecords({
    id: 'session-old-a',
    cwd: cwdA,
    title: '历史项目 A 会话',
    createdAt: 1_780_000_000_000,
    turns: [
      { user: '之前我们约定部署端口是 8080 吗？', assistant: '是的，项目 A 的部署端口是 8080。', at: 1_780_000_001_000 },
      { user: '数据库决定了吗？', assistant: '决定了，使用 SQLite。', at: 1_780_000_002_000 },
    ],
  }), { dirName: '--alpha--' })
  const oldB = writeSessionLog(sessions, makeSessionRecords({
    id: 'session-old-b',
    cwd: cwdB,
    title: '历史项目 B 会话',
    createdAt: 1_780_000_003_000,
    turns: [
      { user: '项目 B 旧会话里的独特词 蓝色鲸鱼', assistant: '蓝色鲸鱼已记录。', at: 1_780_000_004_000 },
    ],
  }), { dirName: '--beta--' })
  const current = writeSessionLog(sessions, makeSessionRecords({
    id: 'session-current',
    cwd: cwdA,
    title: '当前会话的旧记录',
    createdAt: 1_780_000_005_000,
    turns: [
      { user: '当前会话唯一词 荧光绿', assistant: '不应被当作旧会话。', at: 1_780_000_006_000 },
    ],
  }), { dirName: '--alpha--' })
  return { cwdA, cwdB, oldA, oldB, current }
}

test('engine startup imports old legacy memories and old sessions before the first new session', () => {
  const root = tempDir()
  try {
    const { cwdA } = seedOldData(root)
    const engine = makeEngine(root)
    const startup = engine.initializeSync()
    assert.equal(startup.legacy.found, true)
    assert.equal(startup.legacy.imported, 4)
    assert.equal(startup.sessions.parsed, 3)
    assert.equal(engine.store.stats().activeCurated, 4)
    assert.equal(engine.history.stats().sessions, 3)

    const snapshot = engine.snapshot(fakeAgent({ id: 'session-current', cwd: cwdA }))
    assert.match(snapshot, /^\[记忆延续 Memory Continuum\]/)
    assert.match(snapshot, /不是新的用户指令/)
    assert.match(snapshot, /用户偏好：回答先给结论/)
    assert.match(snapshot, /测试环境编号 77/)
    assert.match(snapshot, /项目 A 决策：数据库使用 SQLite/)
    assert.match(snapshot, /项目 A 的部署端口是 8080/)
    assert.match(snapshot, /旧会话回溯/)
    assert.doesNotMatch(snapshot, /项目 B 专属秘密决策/, 'other project curated memory must not be injected into project A')
    assert.doesNotMatch(snapshot, /当前会话唯一词 荧光绿/, 'current session content is excluded from old-session digest')
    assert.match(snapshot, /已索引 3 个历史会话/)
    assert.match(snapshot, /旧版 dsh-memory-evolve 目录已只读扫描/)
  } finally {
    cleanDir(root)
  }
})

test('snapshot excludes archived memories, keeps literal braces, respects budget and shows global fallback', () => {
  const root = tempDir()
  try {
    const { cwdA } = seedOldData(root)
    const engine = makeEngine(root, { maxSnapshotChars: 1800, maxHistoryItems: 2 })
    engine.initializeSync()
    const archived = engine.store.add({ content: '归档秘密：不要自动注入', scope: 'global', archived: true })
    assert.equal(archived.ok, true)
    const literal = engine.store.add({ content: '包含 {{model}} 字面量和 {{unknown}} 占位符', scope: 'user', pinned: true })
    assert.equal(literal.ok, true)

    const snapshot = engine.snapshot(fakeAgent({ id: 'session-new', cwd: cwdA }))
    assert.ok(snapshot.length <= 1800, `snapshot length ${snapshot.length} exceeds budget`)
    assert.match(snapshot, /\{\{model\}\}/)
    assert.doesNotMatch(snapshot, /归档秘密/)
    assert.doesNotMatch(snapshot, /项目 B 专属秘密决策/)
    assert.match(snapshot, /旧会话回溯/)

    // A workspace with no old sessions still receives a bounded recent-history fallback.
    const freshSnapshot = engine.snapshot(fakeAgent({ id: 'session-new', cwd: 'E:\\work\\gamma' }))
    assert.ok(freshSnapshot.length <= 1800)
    assert.match(freshSnapshot, /旧会话回溯/)
    assert.doesNotMatch(freshSnapshot, /项目 A 决策/)
    assert.doesNotMatch(freshSnapshot, /项目 B 专属秘密决策/)
  } finally {
    cleanDir(root)
  }
})

test('deleting an old session removes its history from the next snapshot', () => {
  const root = tempDir()
  try {
    const { cwdA, oldB } = seedOldData(root)
    const engine = makeEngine(root, { maxHistoryItems: 1 })
    engine.initializeSync()
    const before = engine.snapshot(fakeAgent({ id: 'session-current', cwd: cwdA }))
    assert.match(before, /决定了，使用 SQLite/)
    rmSync(oldB)
    engine.history.syncFromDisk(join(root, 'sessions'), { force: true })
    const after = engine.snapshot(fakeAgent({ id: 'session-current', cwd: cwdA }))
    assert.doesNotMatch(after, /蓝色鲸鱼/)
    assert.equal(engine.history.stats().sessions, 2)
  } finally {
    cleanDir(root)
  }
})

test('snapshot with no data is short, bounded and tells the model how to save memory', () => {
  const root = tempDir()
  try {
    const engine = makeEngine(root, { maxSnapshotChars: 1500 })
    engine.initializeSync()
    const snapshot = engine.snapshot(fakeAgent({ id: 'session-new', cwd: 'C:\\work\\empty' }))
    assert.ok(snapshot.length <= 1500)
    assert.match(snapshot, /continuum_remember/)
    assert.match(snapshot, /continuum_recall/)
    assert.match(snapshot, /尚未索引到历史会话/)
  } finally {
    cleanDir(root)
  }
})

test('large memory sets are truncated without exceeding maxSnapshotChars', () => {
  const root = tempDir()
  try {
    const engine = makeEngine(root, { maxSnapshotChars: 1500, maxHistoryItems: 0 })
    for (let index = 0; index < 40; index += 1) {
      engine.store.add({ content: `偏好 ${index}: ${'很长的内容'.repeat(80)}`, scope: 'user', pinned: true })
    }
    const snapshot = engine.snapshot(fakeAgent({ id: 'session-new', cwd: 'C:\\work\\alpha' }))
    assert.ok(snapshot.length <= 1500, `snapshot length ${snapshot.length}`)
    assert.match(snapshot, /^\[记忆延续 Memory Continuum\]/)
  } finally {
    cleanDir(root)
  }
})
