import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { MemoryStore } from '../lib/store.js'
import { legacyProjectHash } from '../lib/config.js'
import {
  cleanLegacyEntry,
  collectLegacyEntries,
  importLegacyMemory,
  splitLegacyEntries,
} from '../lib/legacy.js'
import { cleanDir, tempDir, writeJson, writeText } from './helpers.js'

function treeFingerprint(root) {
  const parts = []
  const walk = (dir) => {
    for (const entry of readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      const full = join(dir, entry.name)
      if (entry.isDirectory()) walk(full)
      else parts.push(`${full.slice(root.length)}:${statSync(full).size}:${readFileSync(full, 'utf8')}`)
    }
  }
  walk(root)
  return parts.join('\n')
}

function seedLegacy(root) {
  writeText(join(root, 'MEMORY.md'), [
    '[id:aaaa1111] [2026-08-01] [summary:部署端口] 本地环境使用端口 8080。',
    '[2026-08-02] [git main] [branch:main,dev] [dsh-only] 用户偏好：回答保持简洁。',
  ].join('\n§\n') + '\n')
  writeText(join(root, 'USER.md'), '[2026-08-03] 用户叫小明，习惯用中文沟通。\n')
  writeText(join(root, 'MEMORY-archive.md'), '[2026-07-01] 已归档的全局事实。\n')
  writeText(join(root, 'USER-archive.md'), '[2026-07-02] 已归档的用户资料。\n')

  const knownCwd = 'C:\\work\\alpha'
  const hashedId = legacyProjectHash(knownCwd)
  writeText(join(root, 'projects', hashedId, 'KEY.md'), [
    '[2026-08-05 10:00] [git main] [branch:main] 项目 A 的部署端口是 9090。',
    '[2026-08-06 11:00] 数据库连接信息 password="super-secret-pass" 不可外传。',
  ].join('\n§\n') + '\n')
  writeText(join(root, 'projects', hashedId, 'MEMORY.md'), '[2026-08-05 12:00] 完成登录页。\n')
  writeText(join(root, 'projects', hashedId, 'KEY-archive.md'), '[2026-08-04 09:00] 旧项目决定。\n')

  writeJson(join(root, 'projects', 'prov00000000', 'PROVENANCE'), {
    enabled: true,
    repoRoot: 'D:\\work\\beta',
  })
  writeText(join(root, 'projects', 'prov00000000', 'KEY.md'), '[2026-08-07 09:30] 项目 B 使用 SQLite。\n')

  writeText(join(root, 'projects', 'unmatched0001', 'KEY.md'), '[2026-08-08 09:30] 找不到路径的旧项目记忆。\n')
  writeText(join(root, 'daily', '2026-08-07.md'), '09:00 [alpha] [git main] 完成记忆导入设计。\n')
  writeText(join(root, 'daily', '2026-08-08.md'), '10:00 [alpha] 修复旧会话回溯。\n')
  return { hashedId, knownCwd }
}

test('legacy entry parser strips program metadata and keeps body', () => {
  const cleaned = cleanLegacyEntry('[id:abcd1234] [2026-08-06 12:30] [git main] [branch:main,dev] [dsh-only] [summary:简介] 正文内容\n第二行')
  assert.equal(cleaned.date, '2026-08-06')
  assert.equal(cleaned.content, '正文内容\n第二行')
  assert.deepEqual(splitLegacyEntries('一\r\n§\r\n二\n§\n三\n'), ['一', '二', '三'])
})

test('legacy import reads every supported track, resolves projects, redacts and is idempotent', () => {
  const root = tempDir()
  const legacy = join(root, 'memories')
  try {
    const { hashedId, knownCwd } = seedLegacy(legacy)
    const before = treeFingerprint(legacy)
    const store = new MemoryStore(join(root, 'store.json'), { maxContentChars: 1000 })
    const first = importLegacyMemory(store, {
      legacyDir: legacy,
      knownProjectPaths: [knownCwd],
      dailyFiles: 30,
    })
    assert.equal(first.found, true)
    assert.equal(first.files, 11)
    assert.equal(first.entries, 13)
    assert.equal(first.imported, 13)
    assert.equal(first.duplicates, 0)
    assert.equal(first.unmatchedProjects, 1)
    assert.equal(first.redacted, 1)
    assert.equal(first.skipped, 0)
    assert.equal(treeFingerprint(legacy), before, 'legacy tree must stay byte-for-byte unchanged')

    const all = store.list({ includeLogs: true })
    const global = all.filter((m) => m.scope === 'global' && m.kind !== 'log')
    const user = all.filter((m) => m.scope === 'user')
    const projects = all.filter((m) => m.scope === 'project')
    const logs = all.filter((m) => m.kind === 'log')
    assert.equal(global.length, 3)
    assert.equal(user.length, 2)
    assert.equal(projects.length, 6)
    assert.equal(logs.length, 3)
    assert.ok(all.some((m) => m.content === '本地环境使用端口 8080。' && m.createdAt.startsWith('2026-08-01')))
    assert.ok(all.some((m) => m.content === '用户偏好：回答保持简洁。' && m.kind === 'fact'))
    assert.ok(user.some((m) => m.archived === true && m.content === '已归档的用户资料。'))
    assert.ok(global.some((m) => m.archived === true && m.content === '已归档的全局事实。'))
    assert.ok(projects.some((m) => m.projectPath === 'c:/work/alpha' && m.content === '项目 A 的部署端口是 9090。'))
    assert.ok(projects.some((m) => m.projectPath === 'c:/work/alpha' && m.archived === true && m.content === '旧项目决定。'))
    assert.ok(projects.some((m) => m.projectPath === 'd:/work/beta' && m.content === '项目 B 使用 SQLite。'))
    const unmatched = projects.find((m) => m.legacyProjectId === 'unmatched0001')
    assert.equal(unmatched.projectPath, null)
    assert.equal(unmatched.content, '找不到路径的旧项目记忆。')
    const dbEntry = projects.find((m) => m.id.startsWith('mc-') && m.content.includes('数据库连接信息'))
    assert.ok(dbEntry, 'redacted project entry should exist')
    assert.doesNotMatch(dbEntry.content, /super-secret-pass/)
    assert.match(dbEntry.content, /\[REDACTED\]/)
    assert.ok(logs.some((m) => m.content === '完成登录页。' && m.projectPath === 'c:/work/alpha'))
    assert.ok(logs.some((m) => m.content === '完成记忆导入设计。'))
    assert.ok(store.getMeta('legacyImport'))

    const second = importLegacyMemory(store, {
      legacyDir: legacy,
      knownProjectPaths: [knownCwd],
      dailyFiles: 30,
    })
    assert.equal(second.imported, 0)
    assert.equal(second.duplicates, 13)
    assert.equal(store.list({ includeLogs: true }).length, 13)
    assert.equal(treeFingerprint(legacy), before, 're-import must remain read-only')
  } finally {
    cleanDir(root)
  }
})

test('legacy import is a no-op when the legacy directory is absent or self-referential', () => {
  const root = tempDir()
  try {
    const store = new MemoryStore(join(root, 'store.json'))
    const missing = collectLegacyEntries({ legacyDir: join(root, 'does-not-exist') })
    assert.equal(missing.summary.found, false)
    assert.equal(missing.entries.length, 0)
    const result = importLegacyMemory(store, { legacyDir: join(root, 'does-not-exist') })
    assert.equal(result.found, false)
    assert.equal(result.imported, 0)
    assert.equal(store.list().length, 0)
  } finally {
    cleanDir(root)
  }
})

test('daily import limit keeps the newest files only', () => {
  const root = tempDir()
  try {
    const legacy = join(root, 'memories')
    for (let day = 1; day <= 5; day += 1) {
      writeText(join(legacy, 'daily', `2026-08-0${day}.md`), `day ${day}\n`)
    }
    const store = new MemoryStore(join(root, 'store.json'))
    importLegacyMemory(store, { legacyDir: legacy, dailyFiles: 2 })
    const contents = store.list({ archived: false }).map((m) => m.content).sort()
    assert.deepEqual(contents, ['day 4', 'day 5'])
  } finally {
    cleanDir(root)
  }
})
