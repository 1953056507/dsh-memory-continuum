const RECALL_RESULT_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  properties: {
    type: { type: 'string' },
    id: { type: 'string' },
    scope: { type: 'string' },
    kind: { type: 'string' },
    date: { type: 'string' },
    project: { type: 'string' },
    text: { type: 'string' },
    source: { type: 'string' },
    sessionId: { type: 'string' },
    title: { type: 'string' },
  },
  required: ['type', 'id', 'scope', 'kind', 'date', 'project', 'text', 'source'],
}

const LIST_ITEM_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  properties: {
    id: { type: 'string' },
    scope: { type: 'string' },
    kind: { type: 'string' },
    content: { type: 'string' },
    project: { type: 'string' },
    createdAt: { type: 'string' },
    updatedAt: { type: 'string' },
    archived: { type: 'boolean' },
    source: { type: 'string' },
  },
  required: ['id', 'scope', 'kind', 'content', 'project', 'createdAt', 'updatedAt', 'archived', 'source'],
}

const OUT_REMEMBER = {
  type: 'object',
  additionalProperties: false,
  properties: {
    ok: { type: 'boolean' },
    message: { type: 'string' },
    id: { type: 'string' },
    scope: { type: 'string' },
    duplicate: { type: 'boolean' },
    redacted: { type: 'boolean' },
  },
  required: ['ok', 'message', 'id', 'scope', 'duplicate', 'redacted'],
}

const OUT_RECALL = {
  type: 'object',
  additionalProperties: false,
  properties: {
    ok: { type: 'boolean' },
    message: { type: 'string' },
    results: { type: 'array', items: RECALL_RESULT_SCHEMA },
  },
  required: ['ok', 'message', 'results'],
}

const OUT_LIST = {
  type: 'object',
  additionalProperties: false,
  properties: {
    ok: { type: 'boolean' },
    message: { type: 'string' },
    memories: { type: 'array', items: LIST_ITEM_SCHEMA },
    stats: { type: 'object', additionalProperties: true },
  },
  required: ['ok', 'message', 'memories', 'stats'],
}

const OUT_FORGET = {
  type: 'object',
  additionalProperties: false,
  properties: {
    ok: { type: 'boolean' },
    message: { type: 'string' },
    id: { type: 'string' },
    archived: { type: 'boolean' },
    restored: { type: 'boolean' },
  },
  required: ['ok', 'message', 'id', 'archived', 'restored'],
}

const OUT_IMPORT = {
  type: 'object',
  additionalProperties: false,
  properties: {
    ok: { type: 'boolean' },
    message: { type: 'string' },
    legacy: { type: 'object', additionalProperties: true },
    sessions: { type: 'object', additionalProperties: true },
    stats: { type: 'object', additionalProperties: true },
  },
  required: ['ok', 'message', 'legacy', 'sessions', 'stats'],
}

function renderRecall(_args, value) {
  const lines = [value.message]
  for (const item of value.results ?? []) {
    if (item.type === 'history') {
      lines.push(`- [${item.id}] (${item.date}${item.project ? `, ${item.project}` : ''}) ${item.text}`)
    } else {
      lines.push(`- [${item.id}] (${item.scope}/${item.kind}, ${item.date}) ${item.text}`)
    }
  }
  return [{ type: 'text', text: lines.join('\n') }]
}

function renderMessage(_args, value) {
  return [{ type: 'text', text: value.message }]
}

function renderList(_args, value) {
  const lines = [value.message]
  for (const memory of value.memories ?? []) {
    lines.push(`- [${memory.id}] (${memory.scope}/${memory.kind}${memory.project ? `, ${memory.project}` : ''}${memory.archived ? ', archived' : ''}) ${memory.content}`)
  }
  return [{ type: 'text', text: lines.join('\n') }]
}

export function createTools(engine) {
  const remember = {
    name: 'continuum_remember',
    host: 'independent',
    description: '保存一条跨会话长期记忆（用户偏好/全局事实/项目决定）。Use when the user explicitly asks to remember something, or confirms a stable preference, fact, or project decision worth keeping across sessions. Do not save secrets.',
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        content: { type: 'string', description: '要长期保存的简洁事实或决定。' },
        scope: {
          type: 'string',
          enum: ['user', 'global', 'project'],
          description: 'user=用户档案（跨项目）；global=全局事实；project=当前项目（需要工作目录或 project_path）。默认 user。',
        },
        kind: {
          type: 'string',
          enum: ['preference', 'fact', 'decision', 'note'],
          description: '记忆类型；省略时 user→preference、global→fact、project→note。',
        },
        project_path: { type: 'string', description: 'scope=project 时可显式指定项目目录；省略则用当前会话工作目录。' },
        pinned: { type: 'boolean', description: '置顶后在列表和上下文注入中优先展示。' },
      },
      required: ['content'],
    },
    output: { schema: OUT_REMEMBER, render: renderMessage },
    execute(args, exec) {
      return engine.remember(args, exec?.agent)
    },
  }

  const recall = {
    name: 'continuum_recall',
    host: 'independent',
    description: '检索跨会话长期记忆和旧会话回溯（包含本插件启用前自动索引的历史对话）。Search curated memories and older session excerpts. Use this before asking the user to repeat earlier context.',
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        query: { type: 'string', description: '关键词或自然语言短语；支持中英文子串与分词匹配。' },
        scope: {
          type: 'string',
          enum: ['all', 'user', 'global', 'project', 'history'],
          description: 'all=全部；user/global=对应长期记忆；project=当前项目的记忆与旧会话；history=只查旧会话。默认 all。',
        },
        limit: { type: 'integer', description: '最多返回条数，默认 6，允许 1–20。' },
        include_archived: { type: 'boolean', description: '是否包含已归档的长期记忆，默认 false。' },
      },
      required: ['query'],
    },
    output: { schema: OUT_RECALL, render: renderRecall },
    execute(args, exec) {
      return engine.recall(args, exec?.agent)
    },
  }

  const list = {
    name: 'continuum_list',
    host: 'independent',
    description: '列出长期记忆及统计信息（可筛选范围、关键词、归档与旧日志）。List stored memories; use continuum_recall for keyword search over old conversations.',
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        scope: {
          type: 'string',
          enum: ['all', 'user', 'global', 'project'],
          description: '筛选范围，默认 all。',
        },
        query: { type: 'string', description: '可选的子串关键词过滤。' },
        include_archived: { type: 'boolean', description: '包含已归档记忆，默认 false。' },
        include_logs: { type: 'boolean', description: '包含旧日志/项目日志导入项，默认 false。' },
        limit: { type: 'integer', description: '最多返回条数，默认 20，允许 1–100。' },
      },
    },
    output: { schema: OUT_LIST, render: renderList },
    execute(args, exec) {
      return engine.listMemories(args, exec?.agent)
    },
  }

  const forget = {
    name: 'continuum_forget',
    host: 'independent',
    description: '归档或恢复一条长期记忆（不物理删除，可随时 restore）。Archive (default) or restore a curated memory by id or unique id prefix.',
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        id: { type: 'string', description: '记忆 id，或唯一前缀。' },
        restore: { type: 'boolean', description: 'true=恢复已归档记忆；false/省略=归档。' },
      },
      required: ['id'],
    },
    output: { schema: OUT_FORGET, render: renderMessage },
    execute(args) {
      return engine.forget(args)
    },
  }

  const importTool = {
    name: 'continuum_import',
    host: 'independent',
    description: '立即重新扫描旧版 dsh-memory-evolve 记忆目录和旧 DSH 会话日志；默认只读、幂等。Refresh legacy-memory and old-session backfill on demand.',
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        legacy: { type: 'boolean', description: '是否扫描旧版记忆目录，默认 true。' },
        sessions: { type: 'boolean', description: '是否扫描旧 DSH 会话，默认 true。' },
        force: { type: 'boolean', description: '是否强制重新解析所有会话文件，默认 true。' },
      },
    },
    output: { schema: OUT_IMPORT, render: renderMessage },
    execute(args) {
      return engine.importAll(args)
    },
  }

  return [remember, recall, list, forget, importTool]
}
