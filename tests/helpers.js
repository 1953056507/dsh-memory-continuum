import { createHash } from 'node:crypto'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import zlib from 'node:zlib'

export function tempDir(prefix = 'dsh-mc-test-') {
  return mkdtempSync(join(tmpdir(), prefix))
}

export function cleanDir(dir) {
  rmSync(dir, { recursive: true, force: true })
}

export function writeText(file, content) {
  mkdirSync(dirname(file), { recursive: true })
  writeFileSync(file, content, 'utf8')
  return file
}

export function writeJson(file, value) {
  return writeText(file, `${JSON.stringify(value, null, 2)}\n`)
}

export function readJson(file) {
  return JSON.parse(readFileSync(file, 'utf8'))
}

export function sha256(value) {
  return createHash('sha256').update(value).digest('hex')
}

let clock = 1_780_000_000_000
export function nextTime(step = 1000) {
  clock += step
  return clock
}

export function makeSessionRecords(options = {}) {
  const id = options.id ?? 'session-test-0001'
  const cwd = options.cwd ?? 'C:\\work\\alpha'
  const createdAt = options.createdAt ?? 1_770_000_000_000
  const origin = options.origin ?? 'root'
  const turns = options.turns ?? []
  const records = [{
    type: 'session',
    version: 4,
    id,
    createdAt,
    cwd,
    parentSession: null,
    isSeeded: false,
    origin,
    delegationDepth: origin === 'subagent' ? 1 : 0,
    agentPreset: 'standard',
  }]
  let seq = 0
  let time = createdAt
  const push = (type, data, surfaceOp) => {
    seq += 1
    time += 10
    records.push({ type, seq, time, data, ...(surfaceOp ? { surfaceOp } : {}) })
  }
  push('user/message', {
    turn: 0,
    content: [{ type: 'text', text: 'runtime snapshot that must be ignored' }],
    source: { kind: 'runtime-context', form: 'snapshot', sections: [] },
    role: 'user',
    id: 'runtime',
  }, 'append')
  push('user/message', {
    turn: 0,
    content: [{ type: 'text', text: 'tool notice that must be ignored' }],
    source: { kind: 'tool-jobs', form: 'notice' },
    role: 'user',
    id: 'notice',
  }, 'append')
  for (let index = 0; index < turns.length; index += 1) {
    const turn = turns[index]
    const turnNumber = turn.turn ?? index + 1
    const turnTime = turn.at ?? createdAt + (index + 1) * 1000
    time = Math.max(time, turnTime - 30)
    push('turn/start', { turn: turnNumber })
    if (turn.user !== null && turn.user !== undefined) {
      push('user/message', {
        ...(options.omitUserTurn === true ? {} : { turn: turnNumber }),
        content: Array.isArray(turn.userContent)
          ? turn.userContent
          : [{ type: 'text', text: String(turn.user) }],
        source: { kind: 'user', rpcId: `rpc-${index}` },
        role: 'user',
        id: `user-${index}`,
      }, 'append')
    }
    const assistantMessages = Array.isArray(turn.assistantMessages)
      ? turn.assistantMessages
      : (turn.assistant === null || turn.assistant === undefined ? [] : [turn.assistant])
    for (let messageIndex = 0; messageIndex < assistantMessages.length; messageIndex += 1) {
      const raw = assistantMessages[messageIndex]
      const content = Array.isArray(raw)
        ? raw
        : [{ type: 'text', text: String(raw) }]
      push('assistant/message', {
        turn: turnNumber,
        step: messageIndex + 1,
        message: { role: 'assistant', content },
        usage: {},
        stream: 'final',
      }, 'append')
    }
    if (turn.toolCall) {
      push('tool/call', {
        turn: turnNumber,
        step: 1,
        callId: `call-${index}`,
        name: 'bash',
        arguments: '{}',
      })
    }
    push('turn/end', { turn: turnNumber, reason: 'done' })
  }
  if (options.title) {
    push('session/title', { title: options.title, messageSeqs: [], source: 'auto' })
  }
  return records
}

export function writeSessionLog(sessionsDir, records, options = {}) {
  const dirName = options.dirName ?? '--project--'
  const id = options.id ?? records.find((record) => record.type === 'session')?.id ?? 'session-unknown'
  const format = options.format ?? 'zstd'
  const base = join(sessionsDir, dirName, id)
  let file
  let data
  const text = `${records.map((record) => JSON.stringify(record)).join('\n')}\n`
  if (format === 'zstd') {
    file = join(base, 'session.v4.jsonl.zstd')
    if (typeof zlib.zstdCompressSync !== 'function') {
      file = join(base, 'session.v4.jsonl')
      data = text
    } else {
      data = zlib.zstdCompressSync(Buffer.from(text, 'utf8'))
    }
  } else {
    file = join(base, 'session.v4.jsonl')
    data = text
  }
  mkdirSync(dirname(file), { recursive: true })
  writeFileSync(file, data)
  return file
}

export function makeFakeCtx(options = {}) {
  const state = { tools: [], contexts: [], routes: [], cleanups: [], logs: [] }
  const services = {
    tools: {
      register(definition) {
        state.tools.push(definition)
        return () => {
          const index = state.tools.indexOf(definition)
          if (index >= 0) state.tools.splice(index, 1)
        }
      },
    },
    systemPrompt: {
      context(definition) {
        state.contexts.push(definition)
        return () => {
          const index = state.contexts.indexOf(definition)
          if (index >= 0) state.contexts.splice(index, 1)
        }
      },
    },
    webServer: {
      register(route) {
        state.routes.push(route)
        return () => {
          const index = state.routes.indexOf(route)
          if (index >= 0) state.routes.splice(index, 1)
        }
      },
    },
    ...(options.services ?? {}),
  }
  const ctx = {
    state,
    tools: services.tools,
    systemPrompt: services.systemPrompt,
    webServer: services.webServer,
    logger: {
      info: (message) => state.logs.push(['info', message]),
      warn: (message) => state.logs.push(['warn', message]),
      error: (message) => state.logs.push(['error', message]),
    },
    effect(fn, label) {
      const disposer = fn()
      if (typeof disposer === 'function') state.cleanups.push(disposer)
      return disposer ?? (() => {})
    },
    inject(names, callback) {
      if (!names.every((name) => services[name] !== undefined)) {
        return { dispose() {} }
      }
      const result = callback(ctx)
      return { dispose() { if (typeof result === 'function') result() } }
    },
    get(name) {
      return services[name]
    },
  }
  return ctx
}

export function fakeAgent(options = {}) {
  return {
    session: {
      id: options.id ?? 'session-current-0001',
      header: {
        id: options.id ?? 'session-current-0001',
        cwd: options.cwd ?? 'C:\\work\\alpha',
        origin: options.origin ?? 'root',
      },
    },
  }
}

/**
 * Validate the JSON Schema subset used by this plugin's tool outputs. It is
 * intentionally small and mirrors what DSH checks before rendering a result.
 */
export function validateSchema(schema, value, path = 'value') {
  const errors = []
  if (!schema || typeof schema !== 'object') return errors
  const types = []
  if (schema.type === 'object') types.push(value !== null && typeof value === 'object' && !Array.isArray(value))
  else if (schema.type === 'array') types.push(Array.isArray(value))
  else if (schema.type === 'string') types.push(typeof value === 'string')
  else if (schema.type === 'boolean') types.push(typeof value === 'boolean')
  else if (schema.type === 'integer') types.push(Number.isInteger(value))
  else if (schema.type === 'number') types.push(typeof value === 'number' && Number.isFinite(value))
  else if (schema.type === 'null') types.push(value === null)
  if (types.length > 0 && !types[0]) {
    errors.push(`${path}: expected ${schema.type}, got ${value === null ? 'null' : Array.isArray(value) ? 'array' : typeof value}`)
    return errors
  }
  if (Array.isArray(schema.enum) && !schema.enum.some((entry) => Object.is(entry, value))) {
    errors.push(`${path}: not in enum`)
  }
  if (schema.type === 'object' && value && typeof value === 'object' && !Array.isArray(value)) {
    const properties = schema.properties ?? {}
    for (const required of schema.required ?? []) {
      if (!Object.prototype.hasOwnProperty.call(value, required)) errors.push(`${path}.${required}: missing required property`)
    }
    if (schema.additionalProperties === false) {
      for (const key of Object.keys(value)) {
        if (!Object.prototype.hasOwnProperty.call(properties, key)) errors.push(`${path}.${key}: additional property not allowed`)
      }
    }
    for (const [key, childSchema] of Object.entries(properties)) {
      if (Object.prototype.hasOwnProperty.call(value, key)) {
        errors.push(...validateSchema(childSchema, value[key], `${path}.${key}`))
      }
    }
  }
  if (Array.isArray(value) && schema.items) {
    value.forEach((item, index) => errors.push(...validateSchema(schema.items, item, `${path}[${index}]`)))
  }
  if (typeof value === 'string') {
    if (typeof schema.minLength === 'number' && value.length < schema.minLength) errors.push(`${path}: too short`)
    if (typeof schema.maxLength === 'number' && value.length > schema.maxLength) errors.push(`${path}: too long`)
  }
  if (typeof value === 'number') {
    if (typeof schema.minimum === 'number' && value < schema.minimum) errors.push(`${path}: below minimum`)
    if (typeof schema.maximum === 'number' && value > schema.maximum) errors.push(`${path}: above maximum`)
  }
  return errors
}
