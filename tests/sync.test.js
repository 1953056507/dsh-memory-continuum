import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { resolveConfig } from '../lib/config.js'
import { MemoryContinuumEngine } from '../lib/engine.js'
import { buildSyncPack, packsEquivalent, SYNC_FORMAT } from '../lib/sync.js'
import { apply as applyPlugin } from '../lib/index.js'
import {
  normalizeGitRemoteUrl,
  createProjectIdentityResolver,
} from '../lib/project-identity.js'
import {
  cleanDir,
  fakeAgent,
  makeFakeCtx,
  makeSessionRecords,
  tempDir,
  writeJson,
  writeSessionLog,
  writeText,
} from './helpers.js'

function gitAvailable() {
  try {
    return spawnSync('git', ['--version'], { stdio: 'ignore' }).status === 0
  } catch {
    return false
  }
}

function git(args, cwd) {
  const result = spawnSync('git', args, { cwd, encoding: 'utf8', windowsHide: true })
  if (result.status !== 0) throw new Error(`git ${args.join(' ')} failed: ${result.stderr || result.stdout}`)
  return result.stdout.trim()
}

function initProjectGit(dir, remoteUrl) {
  mkdirSync(dir, { recursive: true })
  git(['init', '-q'], dir)
  git(['config', 'remote.origin.url', remoteUrl], dir)
}

function engineFor(root, name, overrides = {}) {
  const config = resolveConfig({
    memoryDir: join(root, `${name}-data`),
    legacyMemoryDir: join(root, `${name}-legacy`),
    sessionsDir: join(root, `${name}-sessions`),
    ...overrides,
  }, { DSH_HOME: join(root, name) })
  return new MemoryContinuumEngine(config)
}

function readPack(file) {
  return JSON.parse(readFileSync(file, 'utf8'))
}

test('normalizeGitRemoteUrl maps https/ssh/scp spellings to one project identity', () => {
  assert.equal(normalizeGitRemoteUrl('https://github.com/example/Shared-Project.git'), 'github.com/example/Shared-Project')
  assert.equal(normalizeGitRemoteUrl('git@github.com:example/Shared-Project.git'), 'github.com/example/Shared-Project')
  assert.equal(normalizeGitRemoteUrl('ssh://git@github.com:22/example/Shared-Project.git'), 'github.com:22/example/Shared-Project')
  assert.equal(normalizeGitRemoteUrl('https://user:token@github.com/example/repo.git'), 'github.com/example/repo')
  assert.equal(normalizeGitRemoteUrl('C:\\local\\repo'), null)
  assert.equal(normalizeGitRemoteUrl('/local/repo'), null)
  assert.equal(normalizeGitRemoteUrl('file:///C:/local/repo'), null)
})

test('project identity matches two clones with the same git remote across different paths', { skip: !gitAvailable() }, () => {
  const root = tempDir()
  try {
    const pathA = join(root, 'device-a', 'alpha')
    const pathB = join(root, 'device-b', 'alpha-clone')
    initProjectGit(pathA, 'https://github.com/example/shared-project.git')
    initProjectGit(pathB, 'git@github.com:example/shared-project.git')
    const resolver = createProjectIdentityResolver()
    const a = resolver.resolve(pathA)
    const b = resolver.resolve(pathB)
    assert.equal(a.projectKey, 'git:github.com/example/shared-project')
    assert.equal(b.projectKey, a.projectKey)
    assert.notEqual(a.projectPath, b.projectPath)
    const plain = join(root, 'plain')
    mkdirSync(plain, { recursive: true })
    const fallback = resolver.resolve(plain)
    assert.equal(fallback.source, 'path')
    assert.match(fallback.projectKey, /^path:/)
  } finally {
    cleanDir(root)
  }
})

test('directory sync carries curated memories and compact project recaps to a second device', { skip: !gitAvailable() }, async () => {
  const root = tempDir()
  try {
    const cloud = join(root, 'cloud-drive')
    const pathA = join(root, 'device-a', 'alpha')
    const pathB = join(root, 'device-b', 'alpha-clone')
    initProjectGit(pathA, 'https://github.com/example/cloud-project.git')
    initProjectGit(pathB, 'https://github.com/example/cloud-project.git')

    const sessionsA = join(root, 'a-sessions')
    writeSessionLog(sessionsA, makeSessionRecords({
      id: 'session-cloud-a-1',
      cwd: pathA,
      title: '设备 A 的项目旧会话',
      omitUserTurn: true,
      turns: [
        { user: '上次项目会议结论是什么？', assistant: '项目 Alpha 的部署端口定为 8080。', at: 1_780_000_001_000 },
        { user: '数据库呢？', assistant: '数据库选择 SQLite。', at: 1_780_000_002_000 },
      ],
    }), { dirName: '--alpha--' })

    const deviceA = engineFor(root, 'a', {
      syncProvider: 'directory',
      syncDirectory: cloud,
      syncLogs: false,
    })
    deviceA.initializeSync()
    const agentA = fakeAgent({ id: 'a-main', cwd: pathA })
    const userSaved = deviceA.remember({ content: '用户偏好：答案先给结论', scope: 'user' }, agentA)
    assert.equal(userSaved.ok, true)
    const globalSaved = deviceA.remember({ content: '全局事实：云端同步目标是私有云盘', scope: 'global' }, agentA)
    assert.equal(globalSaved.ok, true)
    const projectSaved = deviceA.remember({ content: '项目 Alpha：部署端口 8080', scope: 'project', kind: 'decision' }, agentA)
    assert.equal(projectSaved.ok, true)
    const log = deviceA.store.add({
      content: '旧日志不应默认同步',
      scope: 'project',
      kind: 'log',
      projectPath: pathA,
      projectKey: deviceA.identity.resolve(pathA).projectKey,
      source: { type: 'legacy-log' },
    })
    assert.equal(log.ok, true)

    const firstSync = await deviceA.syncNow('sync')
    assert.equal(firstSync.ok, true)
    assert.equal(firstSync.pushed, true)
    assert.equal(firstSync.changed, true)
    const packFile = join(cloud, 'memory-sync.json')
    assert.equal(existsSync(packFile), true)
    const pack = readPack(packFile)
    assert.equal(pack.format, SYNC_FORMAT)
    assert.equal(pack.version, 1)
    assert.equal(pack.memories.length, 3)
    assert.equal(pack.memories.some((memory) => memory.content.includes('旧日志不应默认同步')), false)
    assert.equal(pack.sessions.length, 1)
    assert.equal(pack.sessions[0].projectKey, 'git:github.com/example/cloud-project')
    assert.equal(pack.sessions[0].turns.length, 2)

    const deviceB = engineFor(root, 'b', {
      syncProvider: 'directory',
      syncDirectory: cloud,
    })
    deviceB.initializeSync()
    const agentB = fakeAgent({ id: 'b-main', cwd: pathB })
    assert.doesNotMatch(deviceB.snapshot(agentB), /部署端口 8080/)
    const pulled = await deviceB.syncNow('pull')
    assert.equal(pulled.ok, true)
    assert.equal(pulled.merged.memories.added, 3)
    assert.equal(pulled.merged.sessions.added, 1)
    assert.equal(deviceB.store.stats().activeCurated, 3)
    const snapshotB = deviceB.snapshot(agentB)
    assert.match(snapshotB, /项目 Alpha：部署端口 8080/)
    assert.match(snapshotB, /用户偏好：答案先给结论/)
    assert.match(snapshotB, /项目 Alpha 的部署端口定为 8080/)
    assert.match(snapshotB, /上次项目会议结论是什么/)
    assert.doesNotMatch(snapshotB, /旧日志不应默认同步/)
    const projectRecall = deviceB.recall({ query: '部署端口', scope: 'project', limit: 10 }, agentB)
    assert.equal(projectRecall.ok, true)
    assert.ok(projectRecall.results.some((item) => item.type === 'memory' && item.scope === 'project'))
    assert.ok(projectRecall.results.some((item) => item.type === 'history'))

    const pulledAgain = await deviceB.syncNow('pull')
    assert.equal(pulledAgain.ok, true)
    assert.equal(pulledAgain.merged.memories.added, 0)
    assert.equal(pulledAgain.merged.memories.updated, 0)
    assert.equal(pulledAgain.merged.sessions.added, 0)
    assert.equal(deviceB.store.stats().activeCurated, 3)
    assert.equal(deviceB.history.stats().sessions, 1)

    // B adds a project decision locally and pushes; A pulls it.
    const bDecision = deviceB.remember({ content: '项目 Alpha：新设备决定先跑 E2E', scope: 'project', kind: 'decision' }, agentB)
    assert.equal(bDecision.ok, true)
    const pushB = await deviceB.syncNow('sync')
    assert.equal(pushB.pushed, true)
    assert.equal(readPack(packFile).memories.length, 4)
    const pullA = await deviceA.syncNow('pull')
    assert.equal(pullA.merged.memories.added, 1)
    assert.match(deviceA.snapshot(agentA), /新设备决定先跑 E2E/)

    // Archive state is synced with last-write-wins semantics.
    const userId = userSaved.id
    assert.equal(deviceB.forget({ id: userId }).ok, true)
    const pushArchive = await deviceB.syncNow('sync')
    assert.equal(pushArchive.pushed, true)
    await deviceA.syncNow('pull')
    assert.equal(deviceA.store.find(userId)[0].archived, true)
    assert.doesNotMatch(deviceA.snapshot(agentA), /用户偏好：答案先给结论/)

    // A device with a narrower track selection does not erase other tracks in the cloud.
    const deviceC = engineFor(root, 'c', {
      syncProvider: 'directory',
      syncDirectory: cloud,
      syncUser: false,
      syncGlobal: false,
      syncProjectHistory: false,
    })
    deviceC.initializeSync()
    const pullC = await deviceC.syncNow('pull')
    assert.equal(pullC.ok, true)
    assert.equal(deviceC.store.stats().activeCurated, 2, 'only project-scope memories are imported')
    assert.equal(deviceC.history.stats().sessions, 0)
    const syncC = await deviceC.syncNow('sync')
    assert.equal(syncC.ok, true)
    const mergedPack = readPack(packFile)
    assert.equal(mergedPack.memories.length, 4, 'cloud user/global memories are carried unchanged')
    assert.equal(mergedPack.sessions.length, 1, 'cloud project recaps are carried when local history track is off')
    assert.ok(mergedPack.memories.some((memory) => memory.scope === 'user' && memory.id === userId && memory.archived === true))
  } finally {
    cleanDir(root)
  }
})

test('sync pack keeps project recaps compact and obeys track/log switches', () => {
  const root = tempDir()
  try {
    const sessions = join(root, 'sessions')
    const cwd = join(root, 'project-alpha')
    mkdirSync(cwd, { recursive: true })
    for (let index = 0; index < 4; index += 1) {
      writeSessionLog(sessions, makeSessionRecords({
        id: `session-compact-${index}`,
        cwd,
        title: `历史会话 ${index}`,
        createdAt: 1_780_000_000_000 + index * 10000,
        turns: [
          { user: `第 ${index} 个会话的问题 ` + '长'.repeat(300), assistant: `第 ${index} 个会话的回答 ` + '答'.repeat(300), at: 1_780_000_001_000 + index * 10000 },
          { user: `第 ${index} 个会话的第二个问题`, assistant: `第 ${index} 个会话的第二个回答`, at: 1_780_000_002_000 + index * 10000 },
          { user: `第 ${index} 个会话的第三个问题`, assistant: `第 ${index} 个会话的第三个回答`, at: 1_780_000_003_000 + index * 10000 },
        ],
      }), { dirName: '--alpha--' })
    }
    const engine = engineFor(root, 'compact', {
      sessionsDir: sessions,
      syncMaxSessionsPerProject: 2,
      syncMaxTurnsPerProject: 3,
      syncMaxTurnChars: 250,
    })
    engine.updateSyncSettings({ syncOnStart: false })
    engine.initializeSync()
    engine.store.add({ content: '普通项目记忆', scope: 'project', projectPath: cwd, projectKey: engine.identity.resolve(cwd).projectKey })
    engine.store.add({ content: '项目旧日志', scope: 'project', kind: 'log', projectPath: cwd, projectKey: engine.identity.resolve(cwd).projectKey })
    const settings = engine.getSyncSettings()
    const pack = buildSyncPack(engine, settings)
    assert.ok(pack.sessions.length >= 1 && pack.sessions.length <= 2)
    assert.equal(pack.sessions.reduce((sum, session) => sum + session.turns.length, 0), 3)
    assert.equal(pack.sessions[0].id, 'session-compact-3')
    for (const session of pack.sessions) {
      for (const turn of session.turns) {
        assert.ok(turn.user.length <= 250)
        assert.ok(turn.assistant.length <= 250)
      }
    }
    assert.equal(pack.memories.some((memory) => memory.kind === 'log'), false)
    const withLogs = buildSyncPack(engine, { ...settings, syncLogs: true })
    assert.equal(withLogs.memories.some((memory) => memory.kind === 'log'), true)
    assert.equal(packsEquivalent(pack, JSON.parse(JSON.stringify(pack))), true)
    const changed = JSON.parse(JSON.stringify(pack))
    changed.memories[0].content += ' changed'
    assert.equal(packsEquivalent(pack, changed), false)
  } finally {
    cleanDir(root)
  }
})

test('git provider syncs through an empty private repository and stays idempotent', { skip: !gitAvailable() }, async () => {
  const root = tempDir()
  try {
    const bare = join(root, 'memory-vault.git')
    git(['init', '--bare', '-q', bare])
    const pathA = join(root, 'dev-a', 'alpha')
    const pathB = join(root, 'dev-b', 'alpha-clone')
    initProjectGit(pathA, 'https://github.com/example/git-sync-project.git')
    initProjectGit(pathB, 'https://github.com/example/git-sync-project.git')
    const sessionsA = join(root, 'git-a-sessions')
    writeSessionLog(sessionsA, makeSessionRecords({
      id: 'session-git-a-1',
      cwd: pathA,
      title: 'Git 同步旧会话',
      omitUserTurn: true,
      turns: [{ user: 'Git 同步项目约定？', assistant: '项目决定使用 PostgreSQL。' }],
    }), { dirName: '--alpha--' })
    const gitSettings = {
      syncProvider: 'git',
      syncRemote: bare,
      syncBranch: 'vault',
      syncFile: 'data/memory-sync.json',
      syncGitTimeoutMs: 30000,
    }
    const deviceA = engineFor(root, 'git-a', { ...gitSettings, sessionsDir: sessionsA })
    deviceA.initializeSync()
    const agentA = fakeAgent({ id: 'git-a', cwd: pathA })
    deviceA.remember({ content: '项目 Alpha：Git 同步决定使用 PostgreSQL', scope: 'project' }, agentA)
    const pushed = await deviceA.syncNow('sync')
    assert.equal(pushed.ok, true)
    assert.equal(pushed.pushed, true)
    assert.equal(git(['--git-dir', bare, 'show-ref', '--verify', 'refs/heads/vault']).length > 0, true)
    const remotePack = JSON.parse(git(['--git-dir', bare, 'show', 'vault:data/memory-sync.json']))
    assert.equal(remotePack.format, SYNC_FORMAT)
    assert.equal(remotePack.memories.length, 1)
    assert.equal(remotePack.sessions.length, 1)
    const commitsAfterFirst = Number(git(['--git-dir', bare, 'rev-list', '--count', 'refs/heads/vault']))
    const pushedAgain = await deviceA.syncNow('sync')
    assert.equal(pushedAgain.ok, true)
    assert.equal(pushedAgain.changed, false)
    assert.equal(pushedAgain.pushed, false)
    assert.equal(Number(git(['--git-dir', bare, 'rev-list', '--count', 'refs/heads/vault'])), commitsAfterFirst)

    const deviceB = engineFor(root, 'git-b', gitSettings)
    deviceB.initializeSync()
    const agentB = fakeAgent({ id: 'git-b', cwd: pathB })
    const pulled = await deviceB.syncNow('pull')
    assert.equal(pulled.ok, true)
    assert.equal(pulled.merged.memories.added, 1)
    assert.equal(pulled.merged.sessions.added, 1)
    const snapshotB = deviceB.snapshot(agentB)
    assert.match(snapshotB, /Git 同步决定使用 PostgreSQL/)
    assert.match(snapshotB, /项目决定使用 PostgreSQL/)

    deviceB.remember({ content: '全局：Git 同步也支持新设备回写', scope: 'global' }, agentB)
    const pushB = await deviceB.syncNow('sync')
    assert.equal(pushB.pushed, true)
    const pullA = await deviceA.syncNow('pull')
    assert.equal(pullA.merged.memories.added, 1)
    assert.match(deviceA.snapshot(agentA), /Git 同步也支持新设备回写/)
    assert.equal(Number(git(['--git-dir', bare, 'rev-list', '--count', 'refs/heads/vault'])), commitsAfterFirst + 1)
  } finally {
    cleanDir(root)
  }
})

test('configured syncOnStart pulls compact memory before the next snapshot without pushing', async () => {
  const root = tempDir()
  try {
    const cloud = join(root, 'cloud')
    const cwdA = join(root, 'project-a')
    const cwdB = join(root, 'project-b')
    initProjectGit(cwdA, 'https://github.com/example/auto-pull.git')
    initProjectGit(cwdB, 'https://github.com/example/auto-pull.git')
    const deviceA = engineFor(root, 'auto-a', { syncProvider: 'directory', syncDirectory: cloud, syncOnStart: false })
    deviceA.initializeSync()
    deviceA.remember({ content: '自动拉取项目记忆：构建命令 npm run build', scope: 'project' }, fakeAgent({ cwd: cwdA }))
    await deviceA.syncNow('sync')
    const before = readFileSync(join(cloud, 'memory-sync.json'), 'utf8')

    const ctx = makeFakeCtx()
    applyPlugin(ctx, {
      memoryDir: join(root, 'auto-b-data'),
      legacyMemoryDir: join(root, 'auto-b-legacy'),
      sessionsDir: join(root, 'auto-b-sessions'),
      syncProvider: 'directory',
      syncDirectory: cloud,
      syncOnStart: true,
    })
    await new Promise((resolve) => setImmediate(resolve))
    await new Promise((resolve) => setImmediate(resolve))
    const snapshot = ctx.state.contexts[0].text({ agent: fakeAgent({ id: 'new-b', cwd: cwdB }) })
    assert.match(snapshot, /自动拉取项目记忆：构建命令 npm run build/)
    assert.equal(readFileSync(join(cloud, 'memory-sync.json'), 'utf8'), before, 'startup pull must not push/overwrite the cloud pack')
    for (const dispose of ctx.state.cleanups.splice(0).reverse()) dispose()
  } finally {
    cleanDir(root)
  }
})
