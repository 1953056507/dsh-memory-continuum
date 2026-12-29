import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { atomicWriteText } from './fsutil.js'
import { redactSecrets } from './redact.js'
import { truncateText } from './config.js'

export const SYNC_FORMAT = 'dsh-memory-continuum-sync'
export const SYNC_VERSION = 1
export const MAX_PACK_BYTES = 25 * 1024 * 1024

function zeroMerge() {
  return {
    memories: { added: 0, updated: 0, skipped: 0 },
    sessions: { added: 0, updated: 0, skipped: 0 },
  }
}

function trackEnabledFor(record, settings) {
  const scopeAllowed = record.scope === 'user'
    ? settings.syncUser
    : record.scope === 'global'
      ? settings.syncGlobal
      : record.scope === 'project'
        ? settings.syncProjects
        : false
  if (!scopeAllowed) return false
  if (record.kind === 'log') return settings.syncLogs === true
  return true
}

function pickMemory(record) {
  return {
    id: record.id,
    scope: record.scope,
    kind: record.kind,
    content: record.content,
    projectPath: record.projectPath ?? null,
    projectKey: record.projectKey ?? null,
    legacyProjectId: record.legacyProjectId ?? null,
    createdAt: record.createdAt,
    updatedAt: record.updatedAt,
    archived: record.archived === true,
    pinned: record.pinned === true,
  }
}

function pickSession(record) {
  return {
    id: record.id,
    title: record.title ?? '',
    projectPath: record.projectPath ?? null,
    projectKey: record.projectKey ?? null,
    origin: record.origin === 'subagent' ? 'subagent' : 'root',
    createdAt: record.createdAt,
    updatedAt: record.updatedAt,
    turns: (record.turns ?? []).map((turn) => ({
      turn: turn.turn ?? null,
      at: turn.at ?? null,
      user: turn.user ?? '',
      assistant: turn.assistant ?? '',
    })),
  }
}

function canonicalMemory(record) {
  return pickMemory(record)
}

function canonicalSession(record) {
  return pickSession(record)
}

function packComparable(pack) {
  if (!pack) return null
  const memories = (pack.memories ?? []).map(canonicalMemory).sort((a, b) => String(a.id).localeCompare(String(b.id)))
  const sessions = (pack.sessions ?? []).map(canonicalSession).sort((a, b) => String(a.id).localeCompare(String(b.id)))
  return JSON.stringify({ memories, sessions })
}

export function packsEquivalent(left, right) {
  return packComparable(left) === packComparable(right)
}

export function validateSyncPack(pack) {
  if (!pack || typeof pack !== 'object' || Array.isArray(pack)) {
    throw new Error('同步包不是 JSON 对象')
  }
  if (pack.format !== SYNC_FORMAT) {
    throw new Error('同步包格式不匹配（不是 dsh-memory-continuum 同步包）')
  }
  if (pack.version !== SYNC_VERSION) {
    throw new Error(`不支持的同步包版本：${String(pack.version)}`)
  }
  if (!Array.isArray(pack.memories) || !Array.isArray(pack.sessions)) {
    throw new Error('同步包缺少 memories/sessions 数组')
  }
  if (pack.memories.length > 20000 || pack.sessions.length > 2000) {
    throw new Error('同步包记录数超过安全上限')
  }
  return pack
}

function readPackFile(file, remoteLabel) {
  if (!existsSync(file)) return null
  const info = statSync(file)
  if (info.size > MAX_PACK_BYTES) {
    throw new Error(`${remoteLabel}：同步包超过 ${MAX_PACK_BYTES} 字节上限`)
  }
  let parsed
  try {
    parsed = JSON.parse(readFileSync(file, 'utf8'))
  } catch {
    throw new Error(`${remoteLabel}：同步包不是有效 JSON，已停止以免覆盖云端数据`)
  }
  try {
    return validateSyncPack(parsed)
  } catch (error) {
    throw new Error(`${remoteLabel}：${error.message}`)
  }
}

function writePackFile(file, pack) {
  const text = `${JSON.stringify(pack, null, 2)}\n`
  if (Buffer.byteLength(text) > MAX_PACK_BYTES) {
    throw new Error('生成的同步包过大；请关闭旧日志/项目近况同步，或在配置中调低每个项目的会话/对话轮上限')
  }
  mkdirSync(dirname(file), { recursive: true })
  atomicWriteText(file, text)
}

/**
 * Build a compact, deterministic sync pack. Enabled tracks come from the
 * current local store/index. Disabled tracks that already exist in the remote
 * pack are carried through unchanged so one device's narrower settings never
 * erase another device's data.
 */
export function buildSyncPack(engine, settings, options = {}) {
  const remotePack = options.remotePack ?? null
  const memories = []
  const seenMemoryIds = new Set()
  for (const memory of engine.store.all()) {
    if (!trackEnabledFor(memory, settings)) continue
    let projectKey = memory.projectKey ?? null
    if (memory.scope === 'project' && !projectKey && memory.projectPath) {
      try { projectKey = engine.identity.resolve(memory.projectPath).projectKey } catch { projectKey = null }
    }
    const record = pickMemory({ ...memory, projectKey })
    memories.push(record)
    seenMemoryIds.add(record.id)
  }
  if (remotePack) {
    for (const remote of remotePack.memories ?? []) {
      if (!remote || typeof remote !== 'object' || typeof remote.id !== 'string') continue
      if (seenMemoryIds.has(remote.id)) continue
      if (trackEnabledFor(remote, settings)) continue
      const record = pickMemory(remote)
      memories.push(record)
      seenMemoryIds.add(record.id)
    }
  }

  let sessions = []
  if (settings.syncProjectHistory === true) {
    sessions = engine.history.sessionsForSync({
      maxSessionsPerProject: engine.config.syncMaxSessionsPerProject,
      maxTurnsPerProject: engine.config.syncMaxTurnsPerProject,
      maxTurnChars: engine.config.syncMaxTurnChars,
    }).map(pickSession)
  } else if (remotePack) {
    sessions = (remotePack.sessions ?? []).map(pickSession)
  }

  memories.sort((a, b) => String(a.id).localeCompare(String(b.id)))
  sessions.sort((a, b) => String(a.id).localeCompare(String(b.id)))
  const pack = {
    format: SYNC_FORMAT,
    version: SYNC_VERSION,
    generatedAt: new Date().toISOString(),
    generatedBy: engine.getDeviceId(),
    tracks: {
      user: settings.syncUser === true,
      global: settings.syncGlobal === true,
      projects: settings.syncProjects === true,
      projectHistory: settings.syncProjectHistory === true,
      logs: settings.syncLogs === true,
    },
    counts: {
      memories: memories.length,
      sessions: sessions.length,
      turns: sessions.reduce((sum, session) => sum + session.turns.length, 0),
    },
    memories,
    sessions,
  }
  return pack
}

/**
 * Merge only locally enabled tracks from a remote pack into local storage.
 * Last-write-wins per record keeps repeated syncs idempotent.
 */
export function mergeRemotePack(engine, remotePack, settings) {
  validateSyncPack(remotePack)
  const memories = remotePack.memories
    .filter((memory) => memory && typeof memory === 'object' && trackEnabledFor(memory, settings))
    .slice(0, 20000)
  const sessions = settings.syncProjectHistory === true
    ? remotePack.sessions.slice(0, 2000)
    : []
  const memoryResult = engine.store.mergeSyncedMemories(memories)
  const sessionResult = engine.history.importSyncedSessions(sessions)
  return {
    memories: memoryResult,
    sessions: sessionResult,
  }
}

function safeGitError(action, result, remote) {
  let raw = `${result?.stderr ?? ''}\n${result?.stdout ?? ''}`.trim()
  if (remote) raw = raw.split(remote).join('<remote>')
  raw = redactSecrets(raw).text
  const detail = truncateText(raw || `exit code ${String(result?.status ?? 'unknown')}`, 600)
  return new Error(`云同步 Git ${action} 失败：${detail}`)
}

function git(engine, args, options = {}) {
  const env = {
    ...process.env,
    GIT_TERMINAL_PROMPT: '0',
    GCM_INTERACTIVE: 'never',
  }
  const result = spawnSync('git', args, {
    cwd: options.cwd,
    encoding: 'utf8',
    timeout: engine.config.syncGitTimeoutMs,
    maxBuffer: 16 * 1024 * 1024,
    windowsHide: true,
    stdio: ['ignore', 'pipe', 'pipe'],
    env,
  })
  if (result.error) {
    const error = new Error(`无法执行 git：${result.error.message}`)
    error.code = 'GIT_EXEC_FAILED'
    throw error
  }
  if (result.status !== 0 && options.allowFail !== true) {
    throw safeGitError(options.action ?? '操作', result, options.remote)
  }
  return result
}

function cleanWorktree(workDir) {
  if (!existsSync(workDir)) return
  for (const entry of readdirSync(workDir)) {
    if (entry === '.git') continue
    rmSync(join(workDir, entry), { recursive: true, force: true })
  }
}

function packPathFor(workDir, syncFile) {
  const file = resolve(workDir, ...syncFile.split('/'))
  const root = resolve(workDir)
  if (file !== root && !file.startsWith(`${root}${process.platform === 'win32' ? '\\' : '/'}`)) {
    throw new Error('同步文件路径超出了同步目标目录')
  }
  return file
}

/**
 * Prepare the dedicated Git cache (never the user's project repo), fetch the
 * configured branch and return the remote pack if one exists.
 */
function prepareGitTarget(engine, settings) {
  const remote = settings.syncRemote
  if (typeof remote !== 'string' || remote.trim().length === 0) {
    throw new Error('尚未配置 Git 远程仓库地址')
  }
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(remote) && !/^[^@\s/]+@[^:\s]+:.+$/.test(remote) && !existsSync(remote)) {
    throw new Error('Git 远程仓库地址无效（请使用 https/ssh 地址或本地裸仓库路径）')
  }
  const branch = settings.syncBranch
  const workDir = join(engine.config.memoryDir, 'sync-git')
  const ref = `refs/heads/${branch}`
  const probe = git(engine, ['ls-remote', '--exit-code', '--heads', remote, ref], { allowFail: true })
  if (probe.status !== 0 && probe.status !== 2) {
    throw safeGitError('连接远程仓库', probe, remote)
  }
  if (probe.status === 2) {
    // Remote reachable but this branch does not exist yet (including empty repo).
    cleanWorktree(workDir)
    if (existsSync(join(workDir, '.git'))) {
      rmSync(workDir, { recursive: true, force: true })
    }
    mkdirSync(workDir, { recursive: true })
    git(engine, ['init', '-q'], { cwd: workDir, action: '初始化本地缓存' })
    git(engine, ['remote', 'add', 'origin', remote], { cwd: workDir, action: '配置远程仓库', remote })
    git(engine, ['symbolic-ref', 'HEAD', ref], { cwd: workDir, action: '设置同步分支' })
    return { workDir, remotePack: null }
  }
  if (!existsSync(join(workDir, '.git'))) {
    mkdirSync(workDir, { recursive: true })
    git(engine, ['init', '-q'], { cwd: workDir, action: '初始化本地缓存' })
  }
  const remotes = git(engine, ['remote'], { cwd: workDir, allowFail: true }).stdout
    .split(/\r?\n/).map((name) => name.trim()).filter(Boolean)
  if (remotes.includes('origin')) {
    git(engine, ['remote', 'set-url', 'origin', remote], { cwd: workDir, action: '配置远程仓库', remote })
  } else {
    git(engine, ['remote', 'add', 'origin', remote], { cwd: workDir, action: '配置远程仓库', remote })
  }
  const fetch = git(engine, ['fetch', '--no-tags', 'origin', ref], {
    cwd: workDir,
    allowFail: true,
  })
  if (fetch.status !== 0) throw safeGitError('拉取', fetch, remote)
  let checkout = git(engine, ['checkout', '-B', branch, 'FETCH_HEAD'], { cwd: workDir, allowFail: true })
  if (checkout.status !== 0) {
    cleanWorktree(workDir)
    checkout = git(engine, ['checkout', '-B', branch, 'FETCH_HEAD'], {
      cwd: workDir,
      allowFail: true,
      action: '切换同步分支',
      remote,
    })
    if (checkout.status !== 0) throw safeGitError('切换同步分支', checkout, remote)
  }
  const reset = git(engine, ['reset', '--hard', 'FETCH_HEAD'], { cwd: workDir, allowFail: true })
  if (reset.status !== 0) throw safeGitError('更新同步缓存', reset, remote)
  const packFile = packPathFor(workDir, settings.syncFile)
  return { workDir, remotePack: readPackFile(packFile, 'Git 同步仓库') }
}

function isNonFastForward(result) {
  const text = `${result.stdout ?? ''}\n${result.stderr ?? ''}`
  return /non-fast-forward|fetch first|\[rejected\]|failed to push some refs|cannot lock ref/i.test(text)
}

function syncWithDirectory(engine, settings, mode) {
  if (typeof settings.syncDirectory !== 'string' || settings.syncDirectory.trim().length === 0) {
    throw new Error('尚未配置云盘同步目录')
  }
  const dir = resolve(settings.syncDirectory)
  mkdirSync(dir, { recursive: true })
  const file = join(dir, settings.syncFile)
  const remotePack = readPackFile(file, '云盘目录')
  let merged = zeroMerge()
  if (remotePack) merged = mergeRemotePack(engine, remotePack, settings)
  let changed = false
  let pushed = false
  if (mode === 'sync') {
    const next = buildSyncPack(engine, settings, { remotePack })
    changed = remotePack === null || !packsEquivalent(remotePack, next)
    if (changed) {
      writePackFile(file, next)
      pushed = true
    }
  }
  return {
    provider: 'directory',
    mode,
    merged,
    changed,
    pushed,
    targetLabel: '云盘目录',
  }
}

function syncWithGit(engine, settings, mode) {
  const remote = settings.syncRemote
  let merged = zeroMerge()
  let changedAny = false
  const maxAttempts = mode === 'sync' ? 3 : 1
  for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
    const prepared = prepareGitTarget(engine, settings)
    const remotePack = prepared.remotePack
    if (remotePack) {
      const result = mergeRemotePack(engine, remotePack, settings)
      merged.memories.added += result.memories.added
      merged.memories.updated += result.memories.updated
      merged.memories.skipped += result.memories.skipped
      merged.sessions.added += result.sessions.added
      merged.sessions.updated += result.sessions.updated
      merged.sessions.skipped += result.sessions.skipped
    }
    if (mode === 'pull') {
      return {
        provider: 'git',
        mode,
        merged,
        changed: false,
        pushed: false,
        targetLabel: `Git ${settings.syncBranch}`,
      }
    }
    const next = buildSyncPack(engine, settings, { remotePack })
    const changed = remotePack === null || !packsEquivalent(remotePack, next)
    if (!changed) {
      return {
        provider: 'git',
        mode,
        merged,
        changed: false,
        pushed: false,
        targetLabel: `Git ${settings.syncBranch}`,
      }
    }
    changedAny = true
    writePackFile(packPathFor(prepared.workDir, settings.syncFile), next)
    git(engine, ['add', '--', settings.syncFile], { cwd: prepared.workDir, action: '暂存同步包' })
    const diff = git(engine, ['diff', '--cached', '--quiet'], { cwd: prepared.workDir, allowFail: true })
    if (diff.status === 1) {
      git(engine, [
        '-c', 'user.name=dsh-memory-continuum',
        '-c', 'user.email=memory-continuum@localhost',
        'commit', '-m', `memory sync: ${new Date().toISOString()}`,
      ], { cwd: prepared.workDir, action: '提交同步包' })
    } else if (diff.status !== 0) {
      throw safeGitError('检查同步包变更', diff, remote)
    }
    const push = git(engine, ['push', '--set-upstream', 'origin', `HEAD:refs/heads/${settings.syncBranch}`], {
      cwd: prepared.workDir,
      allowFail: true,
    })
    if (push.status === 0) {
      return {
        provider: 'git',
        mode,
        merged,
        changed: changedAny,
        pushed: true,
        attempts: attempt + 1,
        targetLabel: `Git ${settings.syncBranch}`,
      }
    }
    if (!isNonFastForward(push)) {
      throw safeGitError('推送', push, remote)
    }
    if (attempt + 1 >= maxAttempts) {
      throw new Error('云同步 Git 推送冲突：另一台设备刚刚更新了云端，请稍后重试')
    }
  }
  return { provider: 'git', mode, merged, changed: changedAny, pushed: false, targetLabel: `Git ${settings.syncBranch}` }
}

export function syncOnce(engine, settings, options = {}) {
  const mode = options.mode === 'pull' ? 'pull' : 'sync'
  if (options.mode !== undefined && options.mode !== 'pull' && options.mode !== 'sync') {
    throw new Error('同步模式只能是 pull 或 sync')
  }
  if (settings.syncProvider === 'directory') return syncWithDirectory(engine, settings, mode)
  if (settings.syncProvider === 'git') return syncWithGit(engine, settings, mode)
  throw new Error('云同步尚未启用：请先在“记忆延续”页配置同步方式')
}
