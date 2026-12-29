import { test } from 'node:test'
import assert from 'node:assert/strict'
import { rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import {
  HistoryIndex,
  extractTextParts,
  parseSessionRecords,
  queryTokens,
  scoreText,
} from '../lib/history.js'
import {
  cleanDir,
  makeSessionRecords,
  tempDir,
  writeSessionLog,
} from './helpers.js'

test('parseSessionRecords keeps human turns and final assistant text only', () => {
  const records = makeSessionRecords({
    id: 'session-parse-1',
    cwd: 'C:\\work\\alpha',
    title: '部署端口排查',
    createdAt: 1_780_000_000_000,
    turns: [
      {
        user: '请告诉我部署端口',
        assistantMessages: [
          '我先查一下',
          [
            { type: 'text', text: '最终回答：部署端口是 8080。' },
            { type: 'tool-call', id: 'call-1', name: 'bash', arguments: '{}' },
          ],
        ],
        toolCall: true,
        at: 1_780_000_001_000,
      },
      {
        user: '顺便记录 token=ghp_abcdefghijklmnopqrstuvwxyz0123456789',
        assistant: '好的，已记录。',
        at: 1_780_000_002_000,
      },
    ],
  })
  const session = parseSessionRecords(records, { maxTurnChars: 1000, redactSecrets: true })
  assert.equal(session.id, 'session-parse-1')
  assert.equal(session.title, '部署端口排查')
  assert.equal(session.projectPath, 'c:/work/alpha')
  assert.equal(session.turns.length, 2)
  assert.equal(session.turns[0].user, '请告诉我部署端口')
  assert.equal(session.turns[0].assistant, '最终回答：部署端口是 8080。')
  assert.doesNotMatch(session.turns[0].assistant, /我先查一下/)
  assert.match(session.turns[1].user, /\[REDACTED_TOKEN\]/)
  assert.doesNotMatch(session.turns[1].user, /ghp_abcdefghijklmnop/)
  assert.equal(session.stats.turns, 2)
  assert.equal(session.stats.userTurns, 2)
  assert.equal(session.stats.assistantTurns, 2)

  assert.equal(extractTextParts([{ type: 'text', text: 'a' }, { type: 'image', data: 'x' }, { type: 'text', text: 'b' }]), 'a\nb')
  assert.equal(extractTextParts('plain'), 'plain')
  assert.equal(extractTextParts(null), '')
})

test('parseSessionRecords pairs real v4 user messages that omit the turn field', () => {
  // Real DSH 0.4 logs place `turn` on turn/start and assistant/message, not on
  // user/message. The parser must still pair the prompt with its answer.
  const records = makeSessionRecords({
    id: 'session-real-v4-pairing',
    cwd: 'C:\\work\\alpha',
    omitUserTurn: true,
    createdAt: 1_780_000_000_000,
    turns: [
      { user: '真实格式的问题一', assistant: '真实格式的回答一', at: 1_780_000_001_000 },
      { user: '真实格式的问题二', assistant: '真实格式的回答二', at: 1_780_000_002_000 },
    ],
  })
  const session = parseSessionRecords(records, { maxTurnChars: 1000, redactSecrets: true })
  assert.equal(session.turns.length, 2)
  assert.equal(session.turns[0].user, '真实格式的问题一')
  assert.equal(session.turns[0].assistant, '真实格式的回答一')
  assert.equal(session.turns[1].user, '真实格式的问题二')
  assert.equal(session.turns[1].assistant, '真实格式的回答二')
})

test('queryTokens and scoreText support Chinese and English queries', () => {
  const tokens = queryTokens('部署端口 8080')
  assert.ok(tokens.includes('部署端口'))
  assert.ok(tokens.includes('部署'))
  assert.ok(tokens.includes('8080'))
  assert.ok(scoreText('项目的部署端口是 8080', '部署端口') > 0)
  assert.equal(scoreText('完全无关', '部署端口'), 0)
  assert.ok(scoreText('prefers dark mode', 'dark mode') > scoreText('darkness', 'dark mode'))
})

test('HistoryIndex backfills old sessions, supports search, digest and bounds', () => {
  const root = tempDir()
  try {
    const sessionsDir = join(root, 'sessions')
    const fileA = writeSessionLog(sessionsDir, makeSessionRecords({
      id: 'session-a-0001',
      cwd: 'C:\\work\\alpha',
      title: '项目 A 部署',
      createdAt: 1_780_000_000_000,
      turns: [
        { user: '部署端口是什么？', assistant: '项目 A 部署端口是 8080。', at: 1_780_000_001_000 },
        { user: '数据库用什么？', assistant: '项目 A 使用 PostgreSQL。', at: 1_780_000_002_000 },
        { user: '记住我喜欢深色模式', assistant: '已记住深色模式偏好。', at: 1_780_000_003_000 },
      ],
    }), { dirName: '--alpha--' })
    const fileB = writeSessionLog(sessionsDir, makeSessionRecords({
      id: 'session-b-0002',
      cwd: 'D:\\work\\beta',
      title: '项目 B 想法',
      createdAt: 1_780_000_004_000,
      turns: [
        { user: '项目 B 用 SQLite 吗？', assistant: '是的，SQLite 足够。', at: 1_780_000_005_000 },
        { user: '项目 B 的下一步', assistant: '先完成旧会话回溯。', at: 1_780_000_006_000 },
      ],
    }), { dirName: '--beta--', format: 'plain' })

    const index = new HistoryIndex(join(root, 'data', 'history.json'), { maxTurnChars: 2000 })
    const first = index.syncFromDisk(sessionsDir, { force: true })
    assert.equal(first.found, true)
    assert.equal(first.scanned, 2)
    assert.equal(first.parsed, 2)
    assert.equal(first.failed, 0)
    assert.equal(index.stats().sessions, 2)
    assert.equal(index.stats().turns, 5)

    const second = index.syncFromDisk(sessionsDir)
    assert.equal(second.parsed, 0)
    assert.equal(second.unchanged, 2)

    const allHits = index.search('部署端口')
    assert.equal(allHits.length, 1)
    assert.equal(allHits[0].sessionId, 'session-a-0001')
    assert.match(allHits[0].text, /8080/)
    assert.equal(index.search('sqlite')[0].sessionId, 'session-b-0002')
    assert.equal(index.search('部署端口', { onlyProjectPath: 'D:\\work\\beta' }).length, 0)
    assert.equal(index.search('部署端口', { onlyProjectPath: 'C:\\work\\alpha' }).length, 1)

    const sameProject = index.digest({
      currentSessionId: 'session-new',
      projectPath: 'C:\\work\\alpha',
      maxItems: 1,
    })
    assert.equal(sameProject.items.length, 1)
    assert.equal(sameProject.items[0].sessionId, 'session-a-0001')
    assert.equal(sameProject.items[0].sameProject, true)

    const mixed = index.digest({
      currentSessionId: 'session-new',
      projectPath: 'C:\\work\\alpha',
      maxItems: 6,
    })
    assert.ok(mixed.items.some((item) => item.sessionId === 'session-a-0001' && item.sameProject))
    assert.ok(mixed.items.some((item) => item.sessionId === 'session-b-0002' && !item.sameProject))
    assert.ok(mixed.items.length <= 6)

    const excludesCurrent = index.digest({
      currentSessionId: 'session-a-0001',
      projectPath: 'C:\\work\\alpha',
      maxItems: 6,
    })
    assert.ok(excludesCurrent.items.every((item) => item.sessionId !== 'session-a-0001'))

    const freshProject = index.digest({
      currentSessionId: 'session-new',
      projectPath: 'E:\\work\\brand-new',
      maxItems: 2,
    })
    assert.equal(freshProject.items.length, 2)
    assert.ok(freshProject.items.every((item) => item.sameProject === false))

    const recent = index.recent(2)
    assert.equal(recent.length, 2)
    assert.ok(recent.every((item) => typeof item.sessionId === 'string'))

    // Append a new turn to the same session: incremental reparse only that file.
    writeSessionLog(sessionsDir, makeSessionRecords({
      id: 'session-a-0001',
      cwd: 'C:\\work\\alpha',
      title: '项目 A 部署',
      createdAt: 1_780_000_000_000,
      turns: [
        { user: '部署端口是什么？', assistant: '项目 A 部署端口是 8080。', at: 1_780_000_001_000 },
        { user: '数据库用什么？', assistant: '项目 A 使用 PostgreSQL。', at: 1_780_000_002_000 },
        { user: '记住我喜欢深色模式', assistant: '已记住深色模式偏好。', at: 1_780_000_003_000 },
        { user: '新的问题：日志在哪里？', assistant: '日志在 ~/.dsh/logs。', at: 1_780_000_007_000 },
      ],
    }), { dirName: '--alpha--' })
    const third = index.syncFromDisk(sessionsDir)
    assert.equal(third.parsed, 1)
    assert.equal(third.unchanged, 1)
    assert.equal(index.stats().turns, 6)

    // Removing an old session removes it from the index (delete-session compatibility).
    rmSync(fileB)
    const fourth = index.syncFromDisk(sessionsDir)
    assert.equal(fourth.removedSessions, 1)
    assert.equal(index.stats().sessions, 1)
    assert.equal(index.search('SQLite').length, 0)
    assert.equal(index.getKnownProjectPaths().includes('C:\\work\\alpha'), true)
  } finally {
    cleanDir(root)
  }
})

test('HistoryIndex handles missing directory without erasing an existing index', () => {
  const root = tempDir()
  try {
    const sessionsDir = join(root, 'sessions')
    writeSessionLog(sessionsDir, makeSessionRecords({
      id: 'session-keep',
      cwd: 'C:\\work\\alpha',
      turns: [{ user: '保存下来的旧会话', assistant: '好的' }],
    }))
    const index = new HistoryIndex(join(root, 'data', 'history.json'))
    index.syncFromDisk(sessionsDir, { force: true })
    assert.equal(index.stats().sessions, 1)
    const missing = index.syncFromDisk(join(root, 'missing-sessions'))
    assert.equal(missing.found, false)
    assert.equal(index.stats().sessions, 1, 'missing dir means unavailable, not deleted')
  } finally {
    cleanDir(root)
  }
})

test('HistoryIndex service fallback parses stored events and reconciles removals', async () => {
  const root = tempDir()
  try {
    const sessions = {
      'session-svc-1': {
        header: { id: 'session-svc-1', cwd: 'C:\\work\\gamma', origin: 'root', createdAt: 1_780_000_000_000 },
        events: makeSessionRecords({
          id: 'session-svc-1',
          cwd: 'C:\\work\\gamma',
          title: '服务后端会话',
          turns: [{ user: '服务后端记忆测试', assistant: '服务后端回答' }],
        }).slice(1),
        closed: 0,
      },
      'session-svc-2': {
        header: { id: 'session-svc-2', cwd: 'D:\\work\\delta', origin: 'root', createdAt: 1_780_000_000_500 },
        events: makeSessionRecords({
          id: 'session-svc-2',
          cwd: 'D:\\work\\delta',
          title: '另一个服务会话',
          turns: [{ user: '另一个项目的问题', assistant: '另一个回答' }],
        }).slice(1),
        closed: 0,
      },
    }
    let visible = Object.keys(sessions)
    const service = {
      async list() {
        return visible.map((id) => ({
          header: sessions[id].header,
          revision: `rev-${id}`,
          eventCount: sessions[id].events.length,
        }))
      },
      async open(id) {
        return {
          async read() { return { events: sessions[id].events } },
          async close() { sessions[id].closed += 1 },
        }
      },
    }
    const index = new HistoryIndex(join(root, 'data', 'history.json'))
    const first = await index.syncFromService(service)
    assert.equal(first.supported, true)
    assert.equal(first.parsed, 2)
    assert.equal(index.stats().sessions, 2)
    assert.equal(sessions['session-svc-1'].closed, 1)
    assert.equal(index.search('后端记忆')[0].sessionId, 'session-svc-1')

    const second = await index.syncFromService(service)
    assert.equal(second.skipped, 2)
    assert.equal(second.parsed, 0)

    visible = ['session-svc-2']
    const third = await index.syncFromService(service)
    assert.equal(third.removed, 1)
    assert.equal(index.stats().sessions, 1)
    assert.equal(index.search('后端记忆').length, 0)

    visible = []
    const fourth = await index.syncFromService(service)
    assert.equal(fourth.removed, 1)
    assert.equal(index.stats().sessions, 0)
  } finally {
    cleanDir(root)
  }
})

test('service fallback does not overwrite sessions already indexed from disk', async () => {
  const root = tempDir()
  try {
    const sessionsDir = join(root, 'sessions')
    writeSessionLog(sessionsDir, makeSessionRecords({
      id: 'session-both',
      cwd: 'C:\\work\\alpha',
      turns: [{ user: 'diskonlytoken', assistant: '磁盘回答' }],
    }))
    const index = new HistoryIndex(join(root, 'data', 'history.json'))
    index.syncFromDisk(sessionsDir, { force: true })
    const events = makeSessionRecords({
      id: 'session-both',
      cwd: 'C:\\work\\alpha',
      turns: [{ user: 'serviceonlytoken', assistant: '服务回答' }],
    }).slice(1)
    let opened = 0
    const service = {
      async list() {
        return [{ header: { id: 'session-both', cwd: 'C:\\work\\alpha' }, eventCount: events.length, revision: 'r' }]
      },
      async open() {
        opened += 1
        return { async read() { return { events } }, async close() {} }
      },
    }
    const result = await index.syncFromService(service)
    assert.equal(result.skipped, 1)
    assert.equal(opened, 0)
    assert.equal(index.search('diskonlytoken').length, 1)
    assert.equal(index.search('serviceonlytoken').length, 0)
  } finally {
    cleanDir(root)
  }
})

test('HistoryIndex migration re-redacts old turns including synced summaries', () => {
  const root = tempDir()
  try {
    const file = join(root, 'history.json')
    writeFileSync(file, JSON.stringify({
      version: 1,
      updatedAt: new Date().toISOString(),
      files: {},
      sessions: {
        'session-old-redact': {
          id: 'session-old-redact',
          title: '旧记录',
          projectPath: 'c:/work/alpha',
          projectKey: 'path:c:/work/alpha',
          origin: 'root',
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
          source: 'sync',
          turns: [{
            turn: 1,
            at: new Date().toISOString(),
            user: '旧问题',
            assistant: '输入：\n- 用户名：admin\n- 密码：`legacy-secret-123`\n保留其他内容',
          }],
        },
      },
      meta: {},
    }))
    const index = new HistoryIndex(file, { maxTurnChars: 2000, redactSecrets: true })
    const migrated = index.migrateRedaction()
    assert.equal(migrated.updated, 1)
    const session = index.search('旧问题')[0]
    assert.doesNotMatch(session.assistant, /legacy-secret-123/)
    assert.match(session.assistant, /REDACTED/)
    assert.match(session.assistant, /保留其他内容/)
    assert.equal(index.migrateRedaction().updated, 0)
  } finally {
    cleanDir(root)
  }
})
