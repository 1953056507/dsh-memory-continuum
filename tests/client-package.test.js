import { test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import vm from 'node:vm'
import { DEFAULTS } from '../lib/config.js'
import { API_PATHS } from '../lib/api.js'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const read = (relative) => readFileSync(join(ROOT, relative), 'utf8')

test('package manifest wires host, client and bundle patch with isolated identifiers', () => {
  const pkg = JSON.parse(read('package.json'))
  assert.equal(pkg.name, 'dsh-memory-continuum')
  assert.equal(pkg.type, 'module')
  assert.equal(pkg.main, 'lib/index.js')
  assert.equal(pkg.exports['.'], './lib/index.js')
  assert.equal(pkg.exports['./client'], './client.js')
  assert.equal(pkg.dsh.bundle.patch, './cordis.patch.yml')
  assert.equal(pkg.dsh.client.platform, 'web')
  assert.ok(pkg.dsh.client.inject.includes('@deepseek-ai/dsh-client-ui-slots'))
  assert.match(pkg.engines.dsh, />=0\.4\.0-rc\.1/)
  assert.equal(pkg.private, undefined)
  assert.equal(pkg.dependencies, undefined, 'host and client halves use no third-party runtime dependencies')
  for (const file of [
    'lib/index.js', 'client.js', 'cordis.patch.yml', 'README.md', 'README.en.md',
    'LICENSE', 'NOTICE.md', 'CHANGELOG.md', 'icon.svg',
  ]) {
    assert.equal(existsSync(join(ROOT, file)), true, `missing ${file}`)
  }
  for (const entry of pkg.files) {
    assert.equal(existsSync(join(ROOT, entry)), true, `files entry missing: ${entry}`)
  }
})

test('cordis patch inserts exactly one memory-continuum row and does not duplicate upstream ids', () => {
  const patch = read('cordis.patch.yml')
  assert.match(patch, /-\s+insert:/)
  assert.match(patch, /id:\s*memory-continuum/)
  assert.match(patch, /name:\s*dsh-memory-continuum/)
  assert.equal((patch.match(/id:\s*memory-continuum/g) ?? []).length, 1)
  assert.equal(patch.includes('dsh-memory-evolve'), false, 'must not reuse the upstream plugin id/package')
  assert.equal(/kind:\s*exact/.test(read('lib/index.js')), false, 'host code registers routes; patch is YAML only')
})

test('all plugin-facing identifiers are isolated and prefixed', () => {
  const paths = Object.values(API_PATHS)
  assert.equal(new Set(paths).size, 6)
  assert.ok(paths.every((path) => path.startsWith('/memory-continuum/api/')))
  assert.ok(!paths.some((path) => path.startsWith('/delete-session') || path.includes('plugin-manager') || path.includes('memory-evolve')))
  assert.equal(DEFAULTS.autoImportLegacy, true)
  assert.equal(DEFAULTS.autoImportSessions, true)
  const client = read('client.js')
  assert.match(client, /id:\s*"dsh-memory-continuum"/)
  assert.match(client, /API = "\/memory-continuum\/api"/)
  assert.equal(client.includes('pluginManager'), false)
  assert.equal(client.includes('/delete-session'), false)
  assert.equal(client.includes('dsh-memory-evolve/'), false)
})

test('client bundle registers a Plugins-page tab via the DSH 0.4 module loader', () => {
  let captured = null
  const sandbox = {
    window: { __ModuleLoader__: { load(registration) { captured = registration } } },
    navigator: { language: 'zh-CN' },
    URLSearchParams,
    fetch: async () => { throw new Error('fetch should not run during registration') },
    setTimeout,
    clearTimeout,
    console,
  }
  vm.runInNewContext(read('client.js'), sandbox, { filename: 'client.js' })
  assert.ok(captured)
  assert.equal(captured.id, 'dsh-memory-continuum')
  const dummyReact = {
    createElement: () => null,
    useState: (value) => [typeof value === 'function' ? value() : value, () => {}],
    useRef: (value) => ({ current: value }),
    useCallback: (fn) => fn,
    useEffect: () => {},
  }
  const plugin = captured.factory((id) => {
    if (id === 'react') return dummyReact
    throw new Error(`unexpected require: ${id}`)
  })
  assert.equal(typeof plugin.apply, 'function')
  assert.deepEqual(Array.from(plugin.inject), ['slots', 'locale'])

  const state = { dictionaries: null, slotName: null, registration: null, cleanups: [], localeBind: null, slotDisposer: null }
  const ctx = {
    locale: {
      register(namespace, dictionaries) {
        state.dictionaries = { namespace, dictionaries }
        return () => { state.dictionaries = null }
      },
      bind(namespace) {
        state.localeBind = namespace
        return (key) => state.dictionaries?.dictionaries?.zh?.[key] ?? key
      },
    },
    slots: {
      inject(name, callback) {
        state.slotName = name
        state.slotDisposer = callback()
        return state.slotDisposer
      },
      register(registration, component) {
        state.registration = { ...registration, component }
        return () => { state.registration = null }
      },
    },
    effect(fn, label) {
      const disposer = fn()
      if (typeof disposer === 'function') state.cleanups.push(disposer)
      return disposer ?? (() => {})
    },
  }
  plugin.apply(ctx)
  assert.equal(state.localeBind, 'memoryContinuum')
  assert.equal(state.dictionaries.namespace, 'memoryContinuum')
  assert.equal(state.dictionaries.dictionaries.zh.tabLabel, '记忆延续')
  assert.equal(state.slotName, 'plugins.tab')
  assert.equal(state.registration.name, 'plugins.tab')
  assert.equal(state.registration.id, 'memory-continuum')
  assert.equal(state.registration.order, 45)
  assert.equal(state.registration.locale, 'memoryContinuum')
  assert.equal(typeof state.registration.component, 'function')
  assert.equal(state.registration.label(), '记忆延续')
  const face = state.registration.inject()
  assert.equal(typeof face.loadState, 'function')
  assert.equal(typeof face.rescan, 'function')
  assert.equal(typeof face.memoryAction, 'function')
  assert.equal(typeof face.extractMemories, 'function')
  assert.equal(typeof face.saveSync, 'function')
  assert.equal(typeof face.syncNow, 'function')
  assert.match(state.dictionaries.dictionaries.zh.syncTitle, /云同步/)
  assert.equal(typeof state.dictionaries.dictionaries.en.syncTitle, 'string')
  for (const dispose of state.cleanups.reverse()) dispose()
  if (typeof state.slotDisposer === 'function') state.slotDisposer()
  assert.equal(state.registration, null)
})
