import { randomBytes } from 'node:crypto'
import {
  closeSync,
  existsSync,
  mkdirSync,
  openSync,
  renameSync,
  rmSync,
  statSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs'
import { dirname } from 'node:path'

const SLEEP_ARRAY = new Int32Array(new SharedArrayBuffer(4))

function sleepMs(ms) {
  Atomics.wait(SLEEP_ARRAY, 0, 0, ms)
}

/**
 * Small synchronous cross-process lock for tiny JSON stores. The critical
 * sections are only read-modify-write of local JSON files, so a spin lock with
 * a bounded timeout is appropriate and leaves no dependency behind.
 */
export function withFileLock(lockPath, fn, options = {}) {
  const timeoutMs = options.timeoutMs ?? 3000
  const staleMs = options.staleMs ?? 15000
  const started = Date.now()
  mkdirSync(dirname(lockPath), { recursive: true })
  let fd = null
  for (;;) {
    try {
      fd = openSync(lockPath, 'wx')
      try {
        writeFileSync(fd, JSON.stringify({ pid: process.pid, at: Date.now() }))
      } catch (writeError) {
        try { closeSync(fd) } catch { /* ignore */ }
        fd = null
        try { unlinkSync(lockPath) } catch { /* ignore */ }
        throw writeError
      }
      break
    } catch (error) {
      if (error?.code !== 'EEXIST') throw error
      try {
        const info = statSync(lockPath)
        if (Date.now() - info.mtimeMs > staleMs) {
          unlinkSync(lockPath)
          continue
        }
      } catch {
        // The owner released the lock between open and stat; retry at once.
        continue
      }
      if (Date.now() - started > timeoutMs) {
        throw new Error(`timed out waiting for lock ${lockPath}`)
      }
      sleepMs(15)
    }
  }
  try {
    return fn()
  } finally {
    try { closeSync(fd) } catch { /* ignore */ }
    try { unlinkSync(lockPath) } catch { /* ignore */ }
  }
}

export function atomicWriteText(file, text) {
  mkdirSync(dirname(file), { recursive: true })
  const temp = `${file}.tmp.${process.pid}.${randomBytes(4).toString('hex')}`
  try {
    writeFileSync(temp, text, 'utf8')
    renameSync(temp, file)
  } catch (error) {
    try { rmSync(temp, { force: true }) } catch { /* ignore */ }
    throw error
  }
}

export function backupCorruptFile(file) {
  if (!existsSync(file)) return null
  const target = `${file}.corrupt-${new Date().toISOString().replace(/[:.]/g, '-')}`
  try {
    renameSync(file, target)
    return target
  } catch {
    return null
  }
}
