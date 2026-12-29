import { test } from 'node:test'
import assert from 'node:assert/strict'
import { join } from 'node:path'
import { resolveConfig } from '../lib/config.js'
import { MemoryContinuumEngine } from '../lib/engine.js'
import { createTools } from '../lib/tools.js'
import {
  cleanDir,
  fakeAgent,
  makeSessionRecords,
  tempDir,
  validateSchema,
  writeSessionLog,
  writeText,
} from './helpers.js'

function setup(root) {
  const cwdA = 'C:\\work\\alpha'
  writeText(join(root, 'legacy', 'USER.md'), '[2026-08-01] 用户喜欢简洁回答。\n')
  const sessions = join(root, 'sessions')
  writeSessionLog(sessions, makeSessionRecords({
    id: 'session-old-tool-test',
    cwd: cwdA,
    title: '旧会话：部署端口',
    turns: [
      { user: '上次说部署端口是多少？', assistant: '部署端口是 8080。' },
    ],
  }), { dirName: '--alpha--' })
  const config = resolveConfig({
    memoryDir: join(root, 'data'),
    legacyMemoryDir: join(root, 'legacy'),
    sessionsDir: sessions,
  }, { DSH_HOME: root })
  const engine = new MemoryContinuumEngine(config)
  engine.initializeSync()
  return { engine, cwdA, sessions }
}

function callTool(tool, args, agent) {
  const argsErrors = validateSchema(tool.parameters, args)
  assert.deepEqual(argsErrors, [], 'test call args should satisfy the tool parameter schema')
  return Promise.resolve(tool.execute(args, { agent })).then((value) => {
    const errors = validateSchema(tool.output.schema, value)
    assert.deepEqual(errors, [], `tool ${tool.name} output must satisfy its DSH output schema`)
    const rendered = tool.output.render(args, value)
    assert.ok(Array.isArray(rendered) && rendered.length === 1 && rendered[0].type === 'text')
    return value
  })
}

test('tools use isolated continuum_* names, valid schemas and implement memory lifecycle', async () => {
  const root = tempDir()
  try {
    const { engine, cwdA } = setup(root)
    const tools = createTools(engine)
    const byName = Object.fromEntries(tools.map((tool) => [tool.name, tool]))
    assert.deepEqual(tools.map((tool) => tool.name), [
      'continuum_remember',
      'continuum_recall',
      'continuum_list',
      'continuum_forget',
      'continuum_import',
    ])
    for (const tool of tools) {
      assert.equal(tool.host, 'independent')
      assert.equal(typeof tool.output.render, 'function')
      assert.ok(tool.parameters && tool.parameters.type === 'object')
    }

    const agent = fakeAgent({ id: 'session-new-tool', cwd: cwdA })
    const savedUser = await callTool(byName.continuum_remember, {
      content: '用户喜欢用表格做总结',
      scope: 'user',
      kind: 'preference',
      pinned: true,
    }, agent)
    assert.equal(savedUser.ok, true)
    assert.equal(savedUser.scope, 'user')
    assert.match(savedUser.id, /^mc-/)
    const duplicate = await callTool(byName.continuum_remember, { content: '用户喜欢用表格做总结', scope: 'user' }, agent)
    assert.equal(duplicate.duplicate, true)
    assert.equal(duplicate.id, savedUser.id)

    const savedProject = await callTool(byName.continuum_remember, {
      content: '项目 A 决策：发布前必须跑回归测试',
      scope: 'project',
      kind: 'decision',
    }, agent)
    assert.equal(savedProject.ok, true)
    assert.equal(savedProject.scope, 'project')

    const savedSecret = await callTool(byName.continuum_remember, {
      content: '服务令牌 token=ghp_abcdefghijklmnopqrstuvwxyz0123456789',
      scope: 'global',
    }, agent)
    assert.equal(savedSecret.redacted, true)
    const storedSecret = engine.store.find(savedSecret.id)[0]
    assert.doesNotMatch(storedSecret.content, /ghp_abcdefghijklmnop/)
    assert.match(storedSecret.content, /REDACTED/)

    const subagent = fakeAgent({ id: 'session-sub', cwd: cwdA, origin: 'subagent' })
    const blocked = await callTool(byName.continuum_remember, { content: '子代理想写全局', scope: 'global' }, subagent)
    assert.equal(blocked.ok, false)
    const projectFromSubagent = await callTool(byName.continuum_remember, { content: '子代理记录的项目事实', scope: 'project' }, subagent)
    assert.equal(projectFromSubagent.ok, true)

    const noCwdAgent = { session: { id: 'session-no-cwd', header: { origin: 'root' } } }
    const missingProject = await callTool(byName.continuum_remember, { content: '缺少项目路径', scope: 'project' }, noCwdAgent)
    assert.equal(missingProject.ok, false)

    const recalled = await callTool(byName.continuum_recall, { query: '部署端口', limit: 8 }, agent)
    assert.equal(recalled.ok, true)
    assert.ok(recalled.results.length >= 1)
    assert.ok(recalled.results.some((item) => item.type === 'history' && /8080/.test(item.text)))
    const historyOnly = await callTool(byName.continuum_recall, { query: '部署端口', scope: 'history' }, agent)
    assert.ok(historyOnly.results.length >= 1)
    assert.ok(historyOnly.results.every((item) => item.type === 'history'))
    const projectRecall = await callTool(byName.continuum_recall, { query: '回归测试', scope: 'project' }, agent)
    assert.ok(projectRecall.results.some((item) => item.type === 'memory' && /回归测试/.test(item.text)))
    const emptyQuery = await callTool(byName.continuum_recall, { query: '   ' }, agent)
    assert.equal(emptyQuery.ok, false)
    assert.deepEqual(emptyQuery.results, [])

    const listed = await callTool(byName.continuum_list, { scope: 'user', include_archived: true }, agent)
    assert.equal(listed.ok, true)
    assert.ok(listed.memories.some((memory) => memory.id === savedUser.id))
    assert.ok(listed.stats.memory.total >= 3)
    const listedHistory = await callTool(byName.continuum_list, { scope: 'project' }, agent)
    assert.ok(listedHistory.memories.some((memory) => memory.id === savedProject.id))

    const archived = await callTool(byName.continuum_forget, { id: savedUser.id }, agent)
    assert.equal(archived.ok, true)
    assert.equal(archived.archived, true)
    assert.equal(archived.restored, false)
    const afterArchive = await callTool(byName.continuum_list, { scope: 'user' }, agent)
    assert.ok(afterArchive.memories.every((memory) => memory.id !== savedUser.id))
    const archivedList = await callTool(byName.continuum_list, { scope: 'user', include_archived: true }, agent)
    assert.ok(archivedList.memories.some((memory) => memory.id === savedUser.id && memory.archived === true))
    const restored = await callTool(byName.continuum_forget, { id: savedUser.id.slice(0, 8), restore: true }, agent)
    assert.equal(restored.ok, true)
    assert.equal(restored.restored, true)
    assert.equal(restored.archived, false)
    const missing = await callTool(byName.continuum_forget, { id: 'mc-0000000000' }, agent)
    assert.equal(missing.ok, false)

    writeSessionLog(join(root, 'sessions'), makeSessionRecords({
      id: 'session-newly-added',
      cwd: cwdA,
      title: '新完成的旧会话',
      turns: [{ user: '新会话完成后的关键结论 天青色', assistant: '天青色结论已保存。' }],
    }), { dirName: '--alpha--' })
    const imported = await callTool(byName.continuum_import, { force: true }, agent)
    assert.equal(imported.ok, true)
    assert.equal(imported.sessions.disk.parsed, 2)
    assert.equal(imported.stats.history.sessions, 2)
    const recallNew = await callTool(byName.continuum_recall, { query: '天青色', scope: 'history' }, agent)
    assert.ok(recallNew.results.length >= 1)
  } finally {
    cleanDir(root)
  }
})
