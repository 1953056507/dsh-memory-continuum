import { createHash } from 'node:crypto'
import { homedir } from 'node:os'
import { basename, join, resolve } from 'node:path'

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
})

const BOOLEAN_KEYS = new Set([
  'autoImportLegacy',
  'autoImportSessions',
  'injectMemory',
  'redactSecrets',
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
  config.memoryDir = resolve(config.memoryDir ?? join(dshHome, 'memory-continuum'))
  config.legacyMemoryDir = resolve(config.legacyMemoryDir ?? join(dshHome, 'memories'))
  config.sessionsDir = resolve(config.sessionsDir ?? join(dshHome, 'sessions'))
  return config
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
