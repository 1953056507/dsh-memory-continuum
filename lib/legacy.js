import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import {
  cleanMultiline,
  legacyProjectHash,
  normalizeProjectPath,
} from './config.js'

/** Entry delimiter used by dsh-memory-evolve / Hermes memory files. */
export const LEGACY_ENTRY_DELIMITER = '\n§\n'
const MAX_FILE_BYTES = 4 * 1024 * 1024

export function splitLegacyEntries(raw) {
  return String(raw ?? '')
    .replace(/\r\n?/g, '\n')
    .split(/\n\s*§\s*\n/)
    .map((entry) => entry.trim())
    .filter(Boolean)
}

/**
 * Strip dsh-memory-evolve's program-maintained metadata from an entry while
 * preserving the user-authored body. The legacy file itself is never changed.
 */
export function cleanLegacyEntry(raw, options = {}) {
  let rest = String(raw ?? '').replace(/\r\n?/g, '\n').trim()
  let date = null
  let dailyLabelSeen = false
  for (let index = 0; index < 16; index += 1) {
    const before = rest
    rest = rest.replace(/^\[id:[0-9a-f]{8}\]\s*/i, '')
    let match = /^\[(\d{4}-\d{2}-\d{2})(?:[ T]\d{1,2}:\d{2}(?::\d{2})?)?\]\s*/.exec(rest)
    if (match) {
      if (date === null) date = match[1]
      rest = rest.slice(match[0].length)
      continue
    }
    match = (options.target === 'daily'
      ? /^\[?\d{1,2}:\d{2}(?::\d{2})?\]?\s*/
      : /^\[\d{1,2}:\d{2}(?::\d{2})?\]\s*/).exec(rest)
    if (match) {
      rest = rest.slice(match[0].length)
      continue
    }
    match = /^\[(?:git [^\]]+|branch:[^\]]*|dsh-only|summary:[^\]]*)\]\s*/.exec(rest)
    if (match) {
      rest = rest.slice(match[0].length)
      continue
    }
    if (options.target === 'daily' && !dailyLabelSeen) {
      match = /^\[([^\]]+)\]\s*/.exec(rest)
      // Daily entries are stamped `[HH:MM] [project-label] [git …] body`.
      // Do not eat a leading feedback marker, which is part of the body.
      if (match && match[1] !== '反馈') {
        dailyLabelSeen = true
        rest = rest.slice(match[0].length)
        continue
      }
    }
    if (rest === before) break
  }
  return { date, content: cleanMultiline(rest) }
}

function readProvenanceProjectPath(projectDir) {
  const provenance = join(projectDir, 'PROVENANCE')
  if (!existsSync(provenance)) return null
  try {
    const parsed = JSON.parse(readFileSync(provenance, 'utf8'))
    for (const candidate of [parsed?.repoRoot, parsed?.cwd, parsed?.projectPath]) {
      if (typeof candidate === 'string' && candidate.trim().length > 0) {
        const normalized = normalizeProjectPath(candidate)
        if (normalized !== null) return normalized
      }
    }
  } catch {
    // A corrupt or foreign PROVENANCE file only affects project-path matching.
  }
  return null
}

function resolveProjectPath(projectId, projectDir, knownProjectPaths) {
  const fromProvenance = readProvenanceProjectPath(projectDir)
  if (fromProvenance !== null) return { projectPath: fromProvenance, matchedBy: 'provenance' }
  for (const raw of knownProjectPaths) {
    if (legacyProjectHash(raw) === projectId) {
      return { projectPath: normalizeProjectPath(raw), matchedBy: 'cwd' }
    }
  }
  return { projectPath: null, matchedBy: 'unmatched' }
}

/**
 * Collect read-only import descriptors from the legacy dsh-memory-evolve data
 * directory. Files that do not exist are simply skipped.
 */
export function collectLegacyEntries(options) {
  const {
    legacyDir,
    knownProjectPaths = [],
    dailyFiles = 30,
    maxFileBytes = MAX_FILE_BYTES,
    projectKeyFor = null,
  } = options
  const summary = {
    found: false,
    files: 0,
    entries: 0,
    errors: [],
    unmatchedProjects: [],
  }
  if (!legacyDir || !existsSync(legacyDir)) return { summary, entries: [] }
  let legacyStat
  try { legacyStat = statSync(legacyDir) } catch { return { summary, entries: [] } }
  if (!legacyStat.isDirectory()) return { summary, entries: [] }
  summary.found = true

  const descriptors = []
  const rootFiles = [
    ['MEMORY.md', { scope: 'global', kind: 'fact', archived: false, sourceType: 'legacy-memory' }],
    ['USER.md', { scope: 'user', kind: 'preference', archived: false, sourceType: 'legacy-memory' }],
    ['MEMORY-archive.md', { scope: 'global', kind: 'fact', archived: true, sourceType: 'legacy-memory' }],
    ['USER-archive.md', { scope: 'user', kind: 'preference', archived: true, sourceType: 'legacy-memory' }],
  ]
  for (const [name, meta] of rootFiles) {
    const file = join(legacyDir, name)
    if (existsSync(file)) descriptors.push({ file, rel: name, ...meta })
  }

  const projectsDir = join(legacyDir, 'projects')
  if (existsSync(projectsDir)) {
    let projectNames = []
    try {
      projectNames = readdirSync(projectsDir, { withFileTypes: true })
        .filter((entry) => entry.isDirectory())
        .map((entry) => entry.name)
        .sort()
    } catch (error) {
      summary.errors.push(`projects/: ${error.message}`)
    }
    const known = Array.from(new Set(knownProjectPaths.filter((value) => typeof value === 'string' && value.length > 0)))
    for (const projectId of projectNames) {
      const projectDir = join(projectsDir, projectId)
      const resolved = resolveProjectPath(projectId, projectDir, known)
      if (resolved.projectPath === null) summary.unmatchedProjects.push(projectId)
      const files = [
        ['KEY.md', { kind: 'fact', archived: false, sourceType: 'legacy-memory' }],
        ['KEY-archive.md', { kind: 'fact', archived: true, sourceType: 'legacy-memory' }],
        ['MEMORY.md', { kind: 'log', archived: false, sourceType: 'legacy-log' }],
      ]
      for (const [name, meta] of files) {
        const file = join(projectDir, name)
        if (!existsSync(file)) continue
        descriptors.push({
          file,
          rel: `projects/${projectId}/${name}`,
          scope: 'project',
          projectPath: resolved.projectPath,
          legacyProjectId: resolved.projectPath === null ? projectId : null,
          ...meta,
        })
      }
    }
  }

  const dailyDir = join(legacyDir, 'daily')
  if (dailyFiles > 0 && existsSync(dailyDir)) {
    let names = []
    try {
      names = readdirSync(dailyDir)
        .filter((name) => /^\d{4}-\d{2}-\d{2}\.md$/.test(name))
        .sort()
        .slice(-dailyFiles)
    } catch (error) {
      summary.errors.push(`daily/: ${error.message}`)
    }
    for (const name of names) {
      descriptors.push({
        file: join(dailyDir, name),
        rel: `daily/${name}`,
        scope: 'global',
        kind: 'log',
        archived: false,
        sourceType: 'legacy-log',
        date: name.slice(0, 10),
        target: 'daily',
      })
    }
  }

  const entries = []
  for (const descriptor of descriptors) {
    let info
    try {
      info = statSync(descriptor.file)
      if (!info.isFile()) continue
      if (info.size > maxFileBytes) {
        summary.errors.push(`${descriptor.rel}: file larger than ${maxFileBytes} bytes`)
        continue
      }
    } catch (error) {
      summary.errors.push(`${descriptor.rel}: ${error.message}`)
      continue
    }
    let raw
    try {
      raw = readFileSync(descriptor.file, 'utf8').replace(/^\uFEFF/, '')
    } catch (error) {
      summary.errors.push(`${descriptor.rel}: ${error.message}`)
      continue
    }
    summary.files += 1
    const fileDate = descriptor.date ?? null
    for (const rawEntry of splitLegacyEntries(raw)) {
      const cleaned = cleanLegacyEntry(rawEntry, { target: descriptor.target ?? 'memory' })
      if (cleaned.content.length === 0) continue
      const day = cleaned.date ?? fileDate
      const createdAt = day !== null
        ? `${day}T00:00:00.000Z`
        : new Date(info.mtimeMs).toISOString()
      const entry = {
        scope: descriptor.scope,
        kind: descriptor.kind,
        content: cleaned.content,
        projectPath: descriptor.projectPath ?? null,
        projectKey: descriptor.scope === 'project' && descriptor.projectPath && typeof projectKeyFor === 'function'
          ? projectKeyFor(descriptor.projectPath)
          : null,
        legacyProjectId: descriptor.legacyProjectId ?? null,
        archived: descriptor.archived === true,
        createdAt,
        source: { type: descriptor.sourceType, file: descriptor.rel },
      }
      entries.push(entry)
      summary.entries += 1
    }
  }
  return { summary, entries }
}

/**
 * Import legacy entries into the new store. The legacy directory is opened
 * read-only; nothing there is renamed, rewritten, archived or deleted.
 */
export function importLegacyMemory(store, options) {
  const { summary, entries } = collectLegacyEntries(options)
  const at = new Date().toISOString()
  const added = entries.length > 0
    ? store.addMany(entries, { reactivate: false })
    : { ok: true, added: 0, duplicates: 0, skipped: 0, redacted: 0, error: null }
  const result = {
    found: summary.found,
    files: summary.files,
    entries: summary.entries,
    imported: added.added,
    duplicates: added.duplicates,
    skipped: added.skipped,
    redacted: added.redacted,
    unmatchedProjects: summary.unmatchedProjects.length,
    errorCount: summary.errors.length,
    errors: summary.errors.slice(0, 5),
    at,
  }
  try {
    store.setMeta('legacyImport', result)
  } catch {
    // Imported entries are already durable; a meta write failure is non-fatal.
  }
  return result
}
