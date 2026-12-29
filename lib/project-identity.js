import { spawnSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { normalizeProjectPath, projectLabel, sameProjectPath } from './config.js'

/**
 * Normalize common Git remote URL forms to `host/owner/repo` so HTTPS, SSH and
 * `git@host:path` spellings of the same repository share one project key.
 */
export function normalizeGitRemoteUrl(input) {
  const raw = String(input ?? '').trim()
  if (raw.length === 0) return null
  try {
    if (/^[a-z][a-z0-9+.-]*:\/\//i.test(raw)) {
      const url = new URL(raw)
      if (url.protocol === 'file:') return null
      const host = url.hostname.toLowerCase()
      if (host.length === 0) return null
      const port = url.port ? `:${url.port}` : ''
      let path = decodeURIComponent(url.pathname).replace(/^\/+|\/+$/g, '')
      if (path.endsWith('.git')) path = path.slice(0, -4)
      if (path.length === 0) return null
      return `${host}${port}/${path}`
    }
  } catch {
    return null
  }
  // SCP-like Git syntax: git@github.com:owner/repo.git
  if (/^[A-Za-z]:[\\/]/.test(raw) || raw.startsWith('/') || raw.startsWith('\\\\')) return null
  const scp = /^(?:[^@\s/]+@)?([^:/\s]+):(.+)$/.exec(raw)
  if (scp) {
    let path = scp[2].replace(/^\/+|\/+$/g, '')
    if (path.endsWith('.git')) path = path.slice(0, -4)
    if (path.length > 0) return `${scp[1].toLowerCase()}/${path}`
  }
  // Local filesystem remotes are device-specific; fall back to the path key.
  return null
}

function runGitConfig(runner, cwd, args) {
  try {
    const result = runner('git', ['-C', cwd, ...args], {
      encoding: 'utf8',
      timeout: 2000,
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'ignore'],
      env: { ...process.env, GIT_TERMINAL_PROMPT: '0', GCM_INTERACTIVE: 'never' },
    })
    if (!result || result.status !== 0) return null
    const text = String(result.stdout ?? '').trim()
    return text.length > 0 ? text : null
  } catch {
    return null
  }
}

/**
 * Resolve a workspace directory to a stable project identity. A Git remote is
 * preferred so a project cloned to a different path on another device still
 * matches synced project memories. Without a usable remote, the normalized
 * absolute path is the fallback identity.
 */
export function createProjectIdentityResolver(options = {}) {
  const runner = options.runner ?? spawnSync
  const cache = new Map()
  const resolve = (inputPath) => {
    const projectPath = normalizeProjectPath(inputPath)
    if (projectPath === null) {
      return { projectPath: null, projectKey: null, source: 'none', remote: null, label: '' }
    }
    if (cache.has(projectPath)) return cache.get(projectPath)
    const cwd = String(inputPath)
    let remote = null
    if (existsSync(cwd)) {
      remote = runGitConfig(runner, cwd, ['config', '--get', 'remote.origin.url'])
      if (remote === null) {
        const names = runGitConfig(runner, cwd, ['remote'])
        const first = names?.split(/\r?\n/).map((name) => name.trim()).find(Boolean)
        if (first) remote = runGitConfig(runner, cwd, ['config', '--get', `remote.${first}.url`])
      }
    }
    const normalizedRemote = remote === null ? null : normalizeGitRemoteUrl(remote)
    const identity = {
      projectPath,
      projectKey: normalizedRemote === null ? `path:${projectPath}` : `git:${normalizedRemote}`,
      source: normalizedRemote === null ? 'path' : 'git',
      remote: normalizedRemote,
      label: projectLabel(projectPath),
    }
    cache.set(projectPath, identity)
    return identity
  }
  return {
    resolve,
    clear() { cache.clear() },
  }
}

/** Whether a stored memory/session belongs to the given project context. */
export function isSameProjectRecord(record, projectContext) {
  if (!record || !projectContext) return false
  if (projectContext.projectKey && record.projectKey && projectContext.projectKey === record.projectKey) {
    return true
  }
  return sameProjectPath(record.projectPath, projectContext.projectPath)
}
