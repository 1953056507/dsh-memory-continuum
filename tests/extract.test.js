import { test } from 'node:test'
import assert from 'node:assert/strict'
import { join } from 'node:path'
import { resolveConfig } from '../lib/config.js'
import { MemoryContinuumEngine } from '../lib/engine.js'
import { extractMemoryCandidates } from '../lib/extract.js'
import {
  cleanDir,
  fakeAgent,
  makeSessionRecords,
  tempDir,
  writeSessionLog,
} from './helpers.js'

const at = '2026-08-03T10:00:00.000Z'

function sessionWith(turns, options = {}) {
  return {
    id: options.id ?? 'session-extract-1',
    origin: options.origin ?? 'root',
    projectPath: 'c:/work/alpha',
    projectKey: 'git:github.com/example/alpha',
    createdAt: at,
    updatedAt: at,
    turns: turns.map((user, index) => ({
      turn: index + 1,
      at,
      user,
      assistant: 'assistant text with 记住 but ignored',
    })),
  }
}

test('extractMemoryCandidates finds explicit Chinese/English cues and classifies scope', () => {
  const session = sessionWith([
    '记住：以后回答先给结论，不要先铺垫。',
    '以后这个项目都用 pnpm，不要用 npm。',
    'Remember that I prefer concise answers. Thanks!',
    '记住：\n- 每次修改代码后先跑测试\n- 回答时不要使用表情\n- 我的习惯是晚上工作',
    '这个报错是什么意思？',
    '记住 API_KEY=sk-live-abcdefghijklmnop',
    '```bash\n# 以后都用 npm\n```',
    '谢谢',
    '以后再说吧',
    'I prefer dark mode.',
    '记住\n部署端口是 9090',
  ])
  const candidates = extractMemoryCandidates(session, { maxPerSession: 20 })
  const contents = candidates.map((item) => item.content)
  const preference = candidates.find((item) => item.content === '以后回答先给结论，不要先铺垫')
  assert.ok(preference)
  assert.equal(preference.scope, 'user')
  assert.equal(preference.kind, 'preference')
  assert.equal(preference.projectPath, null)
  assert.equal(preference.source.type, 'auto-extract')
  assert.equal(preference.source.sessionId, 'session-extract-1')

  const project = candidates.find((item) => item.content === '以后这个项目都用 pnpm，不要用 npm')
  assert.ok(project)
  assert.equal(project.scope, 'project')
  assert.equal(project.kind, 'decision')
  assert.equal(project.projectPath, 'c:/work/alpha')
  assert.equal(project.projectKey, 'git:github.com/example/alpha')

  assert.ok(contents.includes('I prefer concise answers'))
  assert.ok(contents.includes('每次修改代码后先跑测试'))
  assert.ok(contents.includes('回答时不要使用表情'))
  assert.ok(contents.includes('我的习惯是晚上工作'))
  assert.ok(contents.includes('I prefer dark mode'))
  assert.ok(contents.includes('部署端口是 9090'))
  assert.equal(contents.some((text) => text.includes('API_KEY') || text.includes('sk-live')), false)
  assert.equal(contents.some((text) => text.includes('以后都用 npm')), false)
  assert.equal(contents.some((text) => text.includes('以后再说')), false)
  assert.equal(contents.some((text) => text.includes('这个报错')), false)
  assert.equal(contents.some((text) => text.includes('assistant text')), false)

  const capped = extractMemoryCandidates(session, { maxPerSession: 2 })
  assert.equal(capped.length, 2)
  const subagent = extractMemoryCandidates({ ...session, origin: 'subagent' }, { maxPerSession: 20 })
  assert.equal(subagent.length, 0)
})

test('engine auto-extracts old memories at startup, dedupes and injects them', () => {
  const root = tempDir()
  try {
    const cwd = 'C:\\work\\alpha'
    writeSessionLog(join(root, 'sessions'), makeSessionRecords({
      id: 'session-auto-1',
      cwd,
      title: '旧会话里的偏好',
      omitUserTurn: true,
      turns: [
        { user: '记住：以后回答先给结论，不要先铺垫。', assistant: '好的。', at: 1_780_000_001_000 },
        { user: '以后这个项目提交前都要先跑测试。', assistant: '明白。', at: 1_780_000_002_000 },
        { user: '这个 bug 是什么原因？', assistant: '正在查。', at: 1_780_000_003_000 },
      ],
    }), { dirName: '--alpha--' })
    const config = resolveConfig({
      memoryDir: join(root, 'data'),
      legacyMemoryDir: join(root, 'legacy'),
      sessionsDir: join(root, 'sessions'),
      refreshThrottleMs: 0,
    }, { DSH_HOME: root })
    const engine = new MemoryContinuumEngine(config)
    const startup = engine.initializeSync()
    assert.equal(startup.extracted.added, 2)
    assert.equal(startup.extracted.duplicates, 0)
    const memories = engine.store.list({ archived: false, includeLogs: true })
    assert.equal(memories.length, 2)
    assert.ok(memories.every((memory) => memory.source.type === 'auto-extract'))
    assert.ok(memories.some((memory) => memory.scope === 'user' && memory.content === '以后回答先给结论，不要先铺垫'))
    assert.ok(memories.some((memory) => memory.scope === 'project' && memory.content === '以后这个项目提交前都要先跑测试'))

    const again = engine.extractMemoriesFromHistory()
    assert.equal(again.added, 0)
    assert.equal(again.duplicates, 2)
    assert.equal(engine.store.list({ archived: false, includeLogs: true }).length, 2)

    const snapshot = engine.snapshot(fakeAgent({ id: 'session-new-auto', cwd }))
    assert.match(snapshot, /以后回答先给结论，不要先铺垫/)
    assert.match(snapshot, /以后这个项目提交前都要先跑测试/)
    assert.match(snapshot, /用户档案/)

    // A newly completed session is parsed incrementally and extracted too.
    writeSessionLog(join(root, 'sessions'), makeSessionRecords({
      id: 'session-auto-2',
      cwd,
      title: '新会话里的偏好',
      omitUserTurn: true,
      turns: [{ user: '以后都用 uv 管理 Python 环境。', assistant: '记住了。' }],
    }), { dirName: '--alpha--' })
    engine.snapshot(fakeAgent({ id: 'session-new-auto', cwd }))
    const after = engine.store.list({ archived: false, includeLogs: true })
    assert.equal(after.length, 3)
    assert.ok(after.some((memory) => memory.content === '以后都用 uv 管理 Python 环境'))
  } finally {
    cleanDir(root)
  }
})

test('autoExtractMemories=false disables startup extraction but manual extraction still works', () => {
  const root = tempDir()
  try {
    const cwd = 'C:\\work\\alpha'
    writeSessionLog(join(root, 'sessions'), makeSessionRecords({
      id: 'session-auto-off',
      cwd,
      omitUserTurn: true,
      turns: [{ user: '以后回答请用中文。', assistant: '好的。' }],
    }), { dirName: '--alpha--' })
    const config = resolveConfig({
      memoryDir: join(root, 'data'),
      legacyMemoryDir: join(root, 'legacy'),
      sessionsDir: join(root, 'sessions'),
      autoExtractMemories: false,
    }, { DSH_HOME: root })
    const engine = new MemoryContinuumEngine(config)
    const startup = engine.initializeSync()
    assert.equal(startup.extracted, undefined)
    assert.equal(engine.store.list({ archived: false }).length, 0)
    const manual = engine.extractMemoriesFromHistory()
    assert.equal(manual.added, 1)
    assert.equal(engine.store.list({ archived: false })[0].content, '以后回答请用中文')
  } finally {
    cleanDir(root)
  }
})

test('archived auto-extracted memories are not recreated by later extraction', () => {
  const root = tempDir()
  try {
    writeSessionLog(join(root, 'sessions'), makeSessionRecords({
      id: 'session-archived-auto',
      cwd: 'C:\\work\\alpha',
      omitUserTurn: true,
      turns: [{ user: '以后回答先给结论。', assistant: '好的。' }],
    }), { dirName: '--alpha--' })
    const config = resolveConfig({
      memoryDir: join(root, 'data'),
      legacyMemoryDir: join(root, 'legacy'),
      sessionsDir: join(root, 'sessions'),
    }, { DSH_HOME: root })
    const engine = new MemoryContinuumEngine(config)
    engine.initializeSync()
    const memory = engine.store.list({ archived: false })[0]
    assert.ok(memory)
    engine.forget({ id: memory.id })
    const result = engine.extractMemoriesFromHistory()
    assert.equal(result.added, 0)
    assert.equal(engine.store.list({ archived: false }).length, 0)
    assert.equal(engine.store.list({ archived: true }).length, 1)
  } finally {
    cleanDir(root)
  }
})
