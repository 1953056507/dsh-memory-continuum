import { existsSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const read = (file) => readFileSync(join(root, file), 'utf8')
const failures = []
const check = (condition, message) => { if (!condition) failures.push(message) }

const pkg = JSON.parse(read('package.json'))
check(pkg.name === 'dsh-memory-continuum', 'package name must be dsh-memory-continuum')
check(pkg.type === 'module', 'package must be ESM')
check(pkg.main === 'lib/index.js', 'main must point to lib/index.js')
check(pkg.exports?.['.'] === './lib/index.js', 'exports["."] mismatch')
check(pkg.exports?.['./client'] === './client.js', 'exports["./client"] mismatch')
check(pkg.dsh?.bundle?.patch === './cordis.patch.yml', 'missing dsh.bundle.patch')
check(pkg.dsh?.client?.platform === 'web', 'missing web client declaration')
check(Array.isArray(pkg.dsh?.client?.inject), 'missing client inject list')
check(typeof pkg.engines?.dsh === 'string' && pkg.engines.dsh.includes('>=0.4.0-rc.1'), 'DSH engine range must target 0.4')
check(!pkg.dependencies || Object.keys(pkg.dependencies).length === 0, 'runtime dependencies must stay empty')
for (const file of ['lib/index.js', 'client.js', 'cordis.patch.yml', 'LICENSE', 'NOTICE.md', 'README.md', 'README.en.md', 'CHANGELOG.md', 'icon.svg']) {
  check(existsSync(join(root, file)), `missing file: ${file}`)
}
for (const entry of pkg.files ?? []) {
  check(existsSync(join(root, entry)), `package files entry missing: ${entry}`)
}
const patch = read('cordis.patch.yml')
check(patch.includes('id: memory-continuum') && patch.includes('name: dsh-memory-continuum'), 'cordis patch row mismatch')
check(!patch.includes('dsh-memory-evolve'), 'cordis patch must not reuse upstream row')
const client = read('client.js')
check(client.includes('id: "dsh-memory-continuum"'), 'client loader id mismatch')
check(client.includes('id: "memory-continuum"'), 'plugins.tab id mismatch')
check(!client.includes('pluginManager'), 'client must not call another plugin\'s remote service')
check(!client.includes('/delete-session'), 'client must not call delete-session routes')
const host = read('lib/index.js')
for (const prefix of ['continuum_remember', 'continuum_recall', 'continuum_list', 'continuum_forget', 'continuum_import']) {
  check(read('lib/tools.js').includes(prefix), `missing tool ${prefix}`)
}
check(host.includes("name = 'memory-continuum'"), 'host plugin name mismatch')
if (failures.length > 0) {
  console.error('Package checks failed:')
  for (const failure of failures) console.error(`- ${failure}`)
  process.exit(1)
}
console.log(`Package checks passed: ${pkg.name}@${pkg.version}, ${pkg.files.length} packed paths.`)
