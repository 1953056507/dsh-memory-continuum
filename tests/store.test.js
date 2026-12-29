import { test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, readdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { MemoryStore, contentHash } from '../lib/store.js'
import { normalizeProjectPath, projectLabel, resolveConfig, legacyProjectHash } from '../lib/config.js'
import { redactSecrets } from '../lib/redact.js'
import { cleanDir, tempDir, writeText } from './helpers.js'

test('redactSecrets hides common credential shapes and leaves ordinary text alone', () => {
  const input = [
    '部署端口是 8080，偏好深色模式。',
    'key=sk-live-abcdefghijklmnop',
    'token: ghp_abcdefghijklmnopqrstuvwxyz0123456789',
    'Authorization: Bearer abcdefghijklmnop',
    'password="hunter2-secret"',
    '密码：super-secret-pass',
    '- 密码：`backtick-secret-123`',
    '{"password":"json-secret-456"}',
  ].join('\n')
  const guarded = redactSecrets(input)
  assert.equal(guarded.redacted, true)
  assert.match(guarded.text, /部署端口是 8080/)
  assert.doesNotMatch(guarded.text, /sk-live-abcdefghijklmnop/)
  assert.doesNotMatch(guarded.text, /ghp_abcdefghijklmnop/)
  assert.doesNotMatch(guarded.text, /Bearer abcdefghijklmnop/)
  assert.doesNotMatch(guarded.text, /hunter2-secret/)
  assert.doesNotMatch(guarded.text, /super-secret-pass/)
  assert.doesNotMatch(guarded.text, /backtick-secret-123/)
  assert.doesNotMatch(guarded.text, /json-secret-456/)
  assert.match(guarded.text, /\[REDACTED/)
  assert.equal(redactSecrets('普通文本 tokenizer 不是密钥').redacted, false)
})

test('MemoryStore migration re-redacts legacy records once', () => {
  const dir = tempDir()
  try {
    const file = join(dir, 'store.json')
    writeFileSync(file, JSON.stringify({
      version: 1,
      updatedAt: new Date().toISOString(),
      memories: [{
        id: 'mc-0123456789',
        scope: 'user',
        kind: 'preference',
        content: '- 密码：`legacy-secret-789`',
        projectPath: null,
        legacyProjectId: null,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
        archived: false,
        pinned: false,
        source: { type: 'tool' },
        hash: 'stale',
      }],
      meta: {},
    }))
    const store = new MemoryStore(file)
    const first = store.migrateRedaction()
    assert.equal(first.updated, 1)
    const record = store.all()[0]
    assert.doesNotMatch(record.content, /legacy-secret-789/)
    assert.match(record.content, /REDACTED/)
    assert.notEqual(record.hash, 'stale')
    const second = store.migrateRedaction()
    assert.equal(second.updated, 0)
  } finally {
    cleanDir(dir)
  }
})

test('config resolution uses DSH_HOME defaults and validates input', () => {
  const old = process.env.DSH_HOME
  try {
    const home = tempDir('dsh-mc-home-')
    process.env.DSH_HOME = home
    const config = resolveConfig({}, process.env)
    assert.equal(config.memoryDir, join(home, 'memory-continuum'))
    assert.equal(config.legacyMemoryDir, join(home, 'memories'))
    assert.equal(config.sessionsDir, join(home, 'sessions'))
    assert.equal(config.maxSnapshotChars, 7000)
    assert.equal(config.autoImportSessions, true)
    assert.throws(() => resolveConfig({ nope: true }, process.env), /unknown config key/)
    assert.throws(() => resolveConfig({ injectMemory: 'yes' }, process.env), /must be a boolean/)
    assert.throws(() => resolveConfig({ maxSnapshotChars: 1.5 }, process.env), /must be an integer/)
    const clamped = resolveConfig({ maxSnapshotChars: 10, maxHistoryItems: 1000 }, process.env)
    assert.equal(clamped.maxSnapshotChars, 1500)
    assert.equal(clamped.maxHistoryItems, 30)
    cleanDir(home)
  } finally {
    if (old === undefined) delete process.env.DSH_HOME
    else process.env.DSH_HOME = old
  }
})

test('project path helpers normalize Windows paths and keep legacy hash exact', () => {
  assert.equal(normalizeProjectPath('C:\\Repo\\Alpha\\'), 'c:/repo/alpha')
  assert.equal(normalizeProjectPath('C:/Repo/Alpha'), 'c:/repo/alpha')
  assert.equal(projectLabel('C:\\Repo\\Alpha'), 'alpha')
  assert.match(legacyProjectHash('C:\\Repo\\Alpha'), /^[0-9a-f]{12}$/)
  assert.notEqual(legacyProjectHash('C:\\Repo\\Alpha'), legacyProjectHash('c:\\repo\\alpha'))
  assert.equal(normalizeProjectPath(''), null)
})

test('MemoryStore add, dedupe, scope, archive, restore, list and stats', () => {
  const dir = tempDir()
  try {
    const store = new MemoryStore(join(dir, 'store.json'), { maxContentChars: 200 })
    const a = store.add({ content: '喜欢深色模式', scope: 'user', source: { type: 'tool' } })
    assert.equal(a.ok, true)
    assert.equal(a.duplicate, false)
    assert.match(a.id, /^mc-[0-9a-f]{10}$/)
    const dup = store.add({ content: '喜欢深色模式', scope: 'user' })
    assert.equal(dup.duplicate, true)
    assert.equal(dup.id, a.id)
    const g = store.add({ content: '服务器在杭州', scope: 'global', kind: 'fact' })
    const p = store.add({ content: '项目端口 8080', scope: 'project', kind: 'decision', projectPath: 'C:\\Repo\\A' })
    assert.equal(p.scope, 'project')
    assert.throws(() => store.add({ content: '无项目路径', scope: 'project' }), /项目路径/)
    assert.throws(() => store.add({ content: 'x', scope: 'nope' }), /未知记忆范围/)
    assert.throws(() => store.add({ content: '   ', scope: 'user' }), /不能为空/)

    assert.equal(store.list({ archived: false }).length, 3)
    assert.equal(store.list({ archived: false, scope: 'project', projectPath: 'c:/repo/a' }).length, 1)
    assert.equal(store.list({ archived: false, query: '8080' }).length, 1)
    assert.equal(store.list({ archived: false, query: '喜欢 深色' }).length, 1)
    assert.equal(store.list({ archived: false, query: '不存在' }).length, 0)

    assert.equal(store.setArchived(a.id, true).archived, true)
    assert.equal(store.list({ archived: false }).length, 2)
    assert.equal(store.list({ archived: true }).length, 1)
    assert.equal(store.list({ archived: false, includeLogs: false }).some((m) => m.id === a.id), false)
    assert.equal(store.setArchived(a.id, false).archived, false)
    assert.equal(store.list({ archived: false }).length, 3)

    const stats = store.stats()
    assert.equal(stats.total, 3)
    assert.equal(stats.active, 3)
    assert.equal(stats.activeCurated, 3)
    assert.equal(stats.archived, 0)
    assert.deepEqual(stats.byScope, { user: 1, global: 1, project: 1 })
    assert.equal(contentHash('user', null, '喜欢 深色模式'), contentHash('user', null, ' 喜欢\n深色模式 '))
    assert.equal(g.redacted, false)

    const log = store.add({ content: '今天的日志', scope: 'global', kind: 'log', source: { type: 'legacy-log' } })
    assert.equal(store.stats().activeLogs, 1)
    assert.equal(store.list({ archived: false, includeLogs: false }).length, 3)
    assert.equal(store.list({ archived: false, includeLogs: true }).length, 4)
    assert.equal(store.setArchived(log.id, true).archived, true)
    assert.equal(store.stats().activeLogs, 0)
    assert.equal(store.stats().archivedLogs, 1)
  } finally {
    cleanDir(dir)
  }
})

test('MemoryStore redacts secrets, truncates, pins and handles batch import', () => {
  const dir = tempDir()
  try {
    const store = new MemoryStore(join(dir, 'store.json'), { maxContentChars: 60 })
    const secret = store.add({ content: 'api_key=sk-live-abcdefghijklmnop 请保存', scope: 'user' })
    assert.equal(secret.redacted, true)
    const saved = store.list({ archived: false })[0]
    assert.doesNotMatch(saved.content, /sk-live-abcdefghijklmnop/)
    assert.match(saved.content, /REDACTED/)

    const long = store.add({ content: '很长'.repeat(100), scope: 'global' })
    assert.equal(long.ok, true)
    const longEntry = store.list({ archived: false }).find((m) => m.id === long.id)
    assert.ok(longEntry.content.length <= 60)
    assert.match(longEntry.content, /…$/)

    store.add({ content: '普通记忆', scope: 'global', pinned: true })
    store.add({ content: '较新的记忆', scope: 'global' })
    const listed = store.list({ archived: false, scope: 'global' })
    assert.equal(listed[0].pinned, true)

    const batch = store.addMany([
      { content: '批量一', scope: 'global', kind: 'fact' },
      { content: '批量一', scope: 'global', kind: 'fact' },
      { content: '批量二', scope: 'project', projectPath: 'C:\\Repo\\A' },
      { content: '   ', scope: 'global' },
    ], { reactivate: false })
    assert.equal(batch.added, 2)
    assert.equal(batch.duplicates, 1)
    assert.equal(batch.skipped, 1)

    assert.equal(store.find(long.id).length, 1)
    assert.ok(store.find(long.id.slice(0, 6)).length >= 1)
  } finally {
    cleanDir(dir)
  }
})

test('MemoryStore recovers from corrupt JSON with a backup', () => {
  const dir = tempDir()
  try {
    const file = join(dir, 'store.json')
    writeText(file, '{broken json')
    const store = new MemoryStore(file)
    assert.equal(store.list().length, 0)
    assert.ok(store.warning)
    assert.equal(existsSync(file), false)
    const backups = readdirSync(dir).filter((name) => name.startsWith('store.json.corrupt-'))
    assert.equal(backups.length, 1)
    store.add({ content: '恢复后写入', scope: 'global' })
    assert.equal(existsSync(file), true)
    assert.equal(store.list({ archived: false }).length, 1)
  } finally {
    cleanDir(dir)
  }
})
