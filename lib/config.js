import { createHash } from 'node:crypto'
import { homedir } from 'node:os'
import { basename, join, resolve } from 'node:path'

export const PLUGIN_VERSION = '0.2.0'

export const DEFAULTS = Object.freeze({
  memoryDir: null,
  legacyMemoryDir: null,
  sessionsDir: null,
  autoImportLegacy: true,
  autoImportSessions: true,
  injectMemory: true,
  snapshotOrder: 500,
  maxSnapshotChars: 7000,
  maxHistoryItems: 6,
  maxContentChars: 4000,
  maxTurnChars: 6000,
  maxSessionFiles: 2000,
  maxSessionBytes: 64 * 1024 * 1024,
  legacyDailyFiles: 30,
  redactSecrets: true,
  refreshThrottleMs: 1000,
  // Conservative automatic promotion of explicit memory cues from old/new
  // user turns into curated long-term memories.
  autoExtractMemories: true,
  autoExtractMaxPerSession: 6,
  autoExtractMaxTotal: 100,
  // Optional cross-device sync. Disabled by default; once configured, only
  // the selected memory tracks and compact project recaps are exchanged.
  syncProvider: 'off', // 'off' | 'directory' | 'git'
  syncDirectory: '', // cloud-drive folder, e.g. OneDrive/坚果云 local sync directory
  syncRemote: '', // Git remote URL (private repository recommended)
  syncBranch: 'main',
  syncFile: 'memory-sync.json',
  syncUser: true,
  syncGlobal: true,
  syncProjects: true,
  syncProjectHistory: true,
  syncLogs: false,
  syncOnStart: false,
  syncMaxSessionsPerProject: 6,
  syncMaxTurnsPerProject: 12,
  syncMaxTurnChars: 1200,
  syncGitTimeoutMs: 60000,
})

export const SYNC_SETTING_KEYS = Object.freeze([
  'syncProvider',
  'syncDirectory',
  'syncRemote',
  'syncBranch',
  'syncFile',
  'syncUser',
  'syncGlobal',
  'syncProjects',
  'syncProjectHistory',
  'syncLogs',
  'syncOnStart',
])

const BOOLEAN_KEYS = new Set([
  'autoImportLegacy',
  'autoImportSessions',
  'injectMemory',
  'redactSecrets',
  'autoExtractMemories',
  'syncUser',
  'syncGlobal',
  'syncProjects',
  'syncProjectHistory',
  'syncLogs',
  'syncOnStart',
])

const INTEGER_KEYS = new Set([
  'snapshotOrder',
  'maxSnapshotChars',
  'maxHistoryItems',
  'maxContentChars',
  'maxTurnChars',
  'maxSessionFiles',
  'maxSessionBytes',
  'legacyDailyFiles',
  'refreshThrottleMs',
  'syncMaxSessionsPerProject',
  'syncMaxTurnsPerProject',
  'syncMaxTurnChars',
  'syncGitTimeoutMs',
  'autoExtractMaxPerSession',
  'autoExtractMaxTotal',
])

export function getDshHome(env = process.env) {
  const override = typeof env?.DSH_HOME === 'string' ? env.DSH_HOME.trim() : ''
  return resolve(override.length > 0 ? override : join(homedir(), '.dsh'))
}

export function resolveConfig(raw = {}, env = process.env) {
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new Error('dsh-memory-continuum: config must be an object')
  }
  const dshHome = getDshHome(env)
  const config = { ...DEFAULTS, ...raw }
  for (const key of Object.keys(raw)) {
    if (!(key in DEFAULTS)) {
      throw new Error(`dsh-memory-continuum: unknown config key "${key}"`)
    }
  }
  for (const key of BOOLEAN_KEYS) {
    if (typeof config[key] !== 'boolean') {
      throw new Error(`dsh-memory-continuum: "${key}" must be a boolean`)
    }
  }
  for (const key of INTEGER_KEYS) {
    const value = config[key]
    if (typeof value !== 'number' || !Number.isFinite(value) || !Number.isInteger(value)) {
      throw new Error(`dsh-memory-continuum: "${key}" must be an integer`)
    }
  }
  if (config.snapshotOrder < -100000 || config.snapshotOrder > 100000) {
    throw new Error('dsh-memory-continuum: "snapshotOrder" must be between -100000 and 100000')
  }
  config.maxSnapshotChars = Math.max(1500, Math.min(50000, config.maxSnapshotChars))
  config.maxHistoryItems = Math.max(0, Math.min(30, config.maxHistoryItems))
  config.maxContentChars = Math.max(200, Math.min(20000, config.maxContentChars))
  config.maxTurnChars = Math.max(200, Math.min(40000, config.maxTurnChars))
  config.maxSessionFiles = Math.max(1, Math.min(10000, config.maxSessionFiles))
  config.maxSessionBytes = Math.max(1024 * 1024, config.maxSessionBytes)
  config.legacyDailyFiles = Math.max(0, Math.min(1000, config.legacyDailyFiles))
  config.refreshThrottleMs = Math.max(0, Math.min(600000, config.refreshThrottleMs))
  config.autoExtractMaxPerSession = Math.max(1, Math.min(20, config.autoExtractMaxPerSession))
  config.autoExtractMaxTotal = Math.max(1, Math.min(500, config.autoExtractMaxTotal))
  normalizeSyncFields(config)
  config.memoryDir = resolve(config.memoryDir ?? join(dshHome, 'memory-continuum'))
  config.legacyMemoryDir = resolve(config.legacyMemoryDir ?? join(dshHome, 'memories'))
  config.sessionsDir = resolve(config.sessionsDir ?? join(dshHome, 'sessions'))
  return config
}

function normalizeSyncFields(config) {
  if (!['off', 'directory', 'git'].includes(config.syncProvider)) {
    throw new Error('dsh-memory-continuum: "syncProvider" must be "off", "directory" or "git"')
  }
  const cleanString = (value) => (typeof value === 'string' ? value.trim() : '')
  config.syncDirectory = cleanString(config.syncDirectory)
  config.syncRemote = cleanString(config.syncRemote)
  config.syncBranch = cleanString(config.syncBranch)
  config.syncFile = cleanString(config.syncFile)
  if (config.syncDirectory.length > 0) config.syncDirectory = resolve(config.syncDirectory)
  if (
    config.syncBranch.length === 0
    || config.syncBranch.length > 120
    || config.syncBranch.startsWith('-')
    || !/^[A-Za-z0-9._/-]+$/.test(config.syncBranch)
    || config.syncBranch.includes('..')
  ) {
    throw new Error('dsh-memory-continuum: "syncBranch" is not a safe Git branch name')
  }
  if (
    config.syncFile.length === 0
    || config.syncFile.length > 120
    || config.syncFile.startsWith('/')
    || config.syncFile.includes('..')
    || !/^[A-Za-z0-9._/-]+$/.test(config.syncFile)
  ) {
    throw new Error('dsh-memory-continuum: "syncFile" must be a relative path inside the sync target')
  }
  config.syncMaxSessionsPerProject = Math.max(1, Math.min(50, config.syncMaxSessionsPerProject))
  config.syncMaxTurnsPerProject = Math.max(1, Math.min(100, config.syncMaxTurnsPerProject))
  config.syncMaxTurnChars = Math.max(200, Math.min(6000, config.syncMaxTurnChars))
  config.syncGitTimeoutMs = Math.max(5000, Math.min(300000, config.syncGitTimeoutMs))
  return config
}

/** Merge a partial runtime sync-settings override onto an already resolved config. */
export function mergeSyncSettings(base, patch = {}) {
  if (patch === null || typeof patch !== 'object' || Array.isArray(patch)) {
    throw new Error('dsh-memory-continuum: sync settings must be an object')
  }
  const next = { ...DEFAULTS }
  for (const key of SYNC_SETTING_KEYS) next[key] = base[key]
  for (const [key, value] of Object.entries(patch)) {
    if (!SYNC_SETTING_KEYS.includes(key)) {
      throw new Error(`dsh-memory-continuum: unknown sync setting "${key}"`)
    }
    next[key] = value
  }
  for (const key of ['syncUser', 'syncGlobal', 'syncProjects', 'syncProjectHistory', 'syncLogs', 'syncOnStart']) {
    if (typeof next[key] !== 'boolean') throw new Error(`dsh-memory-continuum: "${key}" must be a boolean`)
  }
  for (const key of ['syncDirectory', 'syncRemote', 'syncBranch', 'syncFile', 'syncProvider']) {
    if (typeof next[key] !== 'string') throw new Error(`dsh-memory-continuum: "${key}" must be a string`)
  }
  normalizeSyncFields(next)
  return Object.fromEntries(SYNC_SETTING_KEYS.map((key) => [key, next[key]]))
}

/**
 * Normalize a workspace path for stable project scoping. Windows paths are
 * case-insensitive and are stored with forward slashes and a lower-case drive.
 */
export function normalizeProjectPath(input) {
  if (input === null || input === undefined) return null
  const raw = String(input).trim()
  if (raw.length === 0) return null
  let value = raw.replace(/\\/g, '/').replace(/\/+$/, '')
  if (/^[A-Za-z]:\//.test(value)) {
    value = value.toLowerCase()
  } else if (value === '') {
    value = '/'
  }
  return value
}

export function sameProjectPath(left, right) {
  const a = normalizeProjectPath(left)
  const b = normalizeProjectPath(right)
  return a !== null && b !== null && a === b
}

export function projectLabel(input) {
  const value = normalizeProjectPath(input)
  if (value === null) return ''
  const parts = value.split('/').filter(Boolean)
  if (parts.length === 0) return '/'
  const base = parts[parts.length - 1]
  if (base.length < 3 || /^\d+$/.test(base)) {
    return parts.length > 1 ? parts.slice(-2).join('/') : base
  }
  return base
}

/** Short session id that skips the common `session-` prefix for display. */
export function shortSessionId(input) {
  const value = String(input ?? '')
  if (value.startsWith('session-') && value.length > 8) return value.slice(8, 16)
  return value.slice(0, 8)
}

/** Legacy dsh-memory-evolve projectHash(): sha1(raw cwd).slice(0, 12). */
export function legacyProjectHash(rawCwd) {
  return createHash('sha1').update(String(rawCwd)).digest('hex').slice(0, 12)
}

export function truncateText(value, maxChars) {
  const text = String(value ?? '')
  if (maxChars <= 0) return ''
  if (text.length <= maxChars) return text
  if (maxChars === 1) return '…'
  return `${text.slice(0, maxChars - 1)}…`
}

export function cleanMultiline(value) {
  return String(value ?? '')
    .replace(/\r\n?/g, '\n')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

export function collapseWhitespace(value) {
  return String(value ?? '').replace(/\s+/g, ' ').trim()
}

export function toIso(value, fallback = new Date().toISOString()) {
  if (typeof value === 'number' && Number.isFinite(value)) {
    const date = new Date(value)
    return Number.isNaN(date.getTime()) ? fallback : date.toISOString()
  }
  if (typeof value === 'string' && value.trim().length > 0) {
    const date = new Date(value)
    return Number.isNaN(date.getTime()) ? fallback : date.toISOString()
  }
  return fallback
}

export function dayStamp(value) {
  const date = value instanceof Date ? value : new Date(value)
  if (Number.isNaN(date.getTime())) return ''
  return date.toISOString().slice(0, 10)
}

export function filenameForProject(input) {
  const label = projectLabel(input) || 'project'
  return basename(label.replace(/[^\w.-]+/g, '_')) || 'project'
}
