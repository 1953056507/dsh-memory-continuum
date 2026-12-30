import { normalizeProjectPath } from './config.js'
import { redactSecrets } from './redact.js'

const PROJECT_MARKER_RE = /(这个项目|本项目|这个仓库|当前项目|项目里|本仓库|本工程|这个工程|this (?:project|repo|repository)|in this (?:project|repo|repository)|for this (?:project|repo|repository))/i

const CUE_PATTERNS = [
  /(?:请)?(?:你)?(?:记住|记一下|记着|别忘了)(?=$|[\s，,：:、])/,
  /以后[^，,。！？!?\n]{0,10}(?:都|一律|统一|只|全部)(?:要|用|使用|按|先|这样)?/,
  /以后[^，,。！？!?\n]{0,10}(?:不要|别|不需要|不准|不能|禁止)/,
  /以后(?:回答|每次|请|要|用|按|先)/,
  /今后[^，,。！？!?\n]{0,10}(?:都|一律|统一|只|全部|不要|别|不需要)/,
  /每次(?:都|回答|先|要|不要|别)/,
  /回答(?:时|的时候)?(?:请)?(?:先|要|不要|别|用)/,
  /(?:统一|默认)(?:用|使用|按|先)/,
  /(?:不要|别)再用/,
  /我(?:更|比较|很|一直|通常|平时)?(?:喜欢|习惯|偏好|不喜欢|讨厌)/,
  /我希望(?:你|以后|每次|回答|默认|始终|一直|都)/,
  /我要求(?:你|以后|每次|回答|默认|始终|一直|都)/,
  /我的(?:习惯|偏好|要求|名字|职业|身份|称呼)(?:是|叫)/,
  /对我(?:来说|而言)/,
  /\bremember(?:\s+that)?\b/i,
  /\bfrom now on\b/i,
  /\bgoing forward\b/i,
  /\bI\s+(?:really\s+|usually\s+|always\s+|never\s+)?(?:prefer|like|love|hate|dislike)\b/i,
  /\bmy\s+(?:name|preferences?|job|role|habits?|style|rule)\s+is\b/i,
  /\b(?:always|never)\s+(?:use|do|answer|reply|write|call|run|prefer)\b/i,
  /\bplease\s+(?:always|never|use|reply|answer|call|write)\b/i,
]

const PURE_REMEMBER_LINE_RE = /^\s*(?:[-*•]\s*)?(?:\*\*)?(?:请)?(?:你)?(?:记住|记一下|记着|别忘了)(?:\*\*)?\s*[:：，,]?\s*$/i
const REMEMBER_PREFIX_RE = /^\s*(?:[-*•]\s*)?(?:\*\*)?(?:请)?(?:你)?(?:记住|记一下|记着|别忘了|remember(?:\s+that)?)(?:\*\*)?\s*[，,：:、-]?\s*/i
const SECRET_MARKER_RE = /(?:api[_ -]?key|access[_ -]?token|refresh[_ -]?token|password|passwd|private[_ -]?key|secret|密码|密钥|令牌|验证码)\s*[:=：是]/i
const TASK_PREFIX_RE = /^(?:请?(?:你|帮我|帮忙|给我)|你(?:先|帮|看|来)|看一下|看下|做一个|做个|补上|补个|加上|加个|改一下|写一个|写个|根据|打开|查一下|告诉|列出|把|将|internal\/|https?:\/\/|www\.|[A-Za-z]:[\\/]|(?:帮我|请你|请帮|麻烦))/i
const QUESTION_HINT_RE = /(?:能不能|可不可以|是否可以|有没有可能|如何|咋样)/
const SKIP_CONTENT_RE = [
  /以后(?:再说|再看|有机会|有空|吧)/,
  /^(?:谢谢|好的?|嗯+|ok|okay|thanks?)[\s，,。.!！~～]*$/i,
]

function stripCodeBlocks(text) {
  return String(text ?? '')
    .replace(/```[\s\S]*?```/g, '\n')
    .replace(/~~~[\s\S]*?~~~/g, '\n')
}

export function splitSentences(line) {
  const prepared = String(line ?? '').replace(/\.\s+(?=[A-Z])/g, '.\n')
  const result = []
  for (const part of prepared.split(/\n+/)) {
    const matches = part.match(/[^。！？!?；;]+(?:[。！？!?；;]+|$)/g) ?? []
    for (const match of matches) {
      const text = match.trim()
      if (text.length > 0) result.push(text)
    }
  }
  return result
}

function isQuestion(raw) {
  return /[?？]\s*$/.test(String(raw ?? '').trim())
}

export function hasCue(raw) {
  return CUE_PATTERNS.some((pattern) => pattern.test(raw))
}

export function cleanCandidate(raw) {
  let text = String(raw ?? '').trim()
  text = text.replace(/^[-*•]\s+/, '').replace(/^\d+[.)、]\s+/, '')
  text = text.replace(/\*\*([^*]+)\*\*/g, '$1').replace(/`([^`]+)`/g, '$1')
  text = text.replace(REMEMBER_PREFIX_RE, '')
  text = text.replace(/^["“”'‘’]+|["“”'‘’]+$/g, '')
  text = text.replace(/[\s，,、；;:：-]+$/g, '').replace(/[。.!！]+$/g, '').replace(/\s+/g, ' ').trim()
  return text
}

export function qualify(raw, cleaned, options) {
  if (isQuestion(raw)) return false
  if (cleaned.length < 6 || cleaned.length > 400) return false
  if (SKIP_CONTENT_RE.some((pattern) => pattern.test(cleaned))) return false
  if (TASK_PREFIX_RE.test(cleaned) || QUESTION_HINT_RE.test(cleaned)) return false
  if (SECRET_MARKER_RE.test(raw) || cleaned.includes('[REDACTED')) return false
  if (redactSecrets(raw).redacted) return false
  if (/^[$>#]\s*/.test(cleaned) || /^(?:PS>|C:\\|PS [A-Z]:\\)/.test(cleaned)) return false
  if (cleaned.includes('\n')) return false
  return true
}

/**
 * Conservative, rule-based extraction of long-term memories from user turns.
 *
 * It looks for explicit memory cues ("记住…", "以后…", "每次…", "I prefer…"),
 * strips the cue only when it is a wrapper, and skips questions, transient
 * chatter and anything secret-shaped. It never invents facts: each memory is
 * a sentence the user actually wrote. Returns candidate objects ready for
 * MemoryStore.addMany().
 */
export function extractMemoryCandidates(session, options = {}) {
  if (!session || session.origin === 'subagent' || !Array.isArray(session.turns)) return []
  const maxPerSession = Math.max(1, Math.min(50, options.maxPerSession ?? 6))
  const projectPath = normalizeProjectPath(session.projectPath)
  const projectKey = typeof session.projectKey === 'string' && session.projectKey.length > 0
    ? session.projectKey
    : (projectPath ? `path:${projectPath}` : null)
  const candidates = []
  const seen = new Set()

  const addCandidate = (raw, turn) => {
    if (candidates.length >= maxPerSession) return
    const cleaned = cleanCandidate(raw)
    if (!qualify(raw, cleaned, options)) return
    const scope = projectPath !== null && PROJECT_MARKER_RE.test(cleaned) ? 'project' : 'user'
    const key = `${scope}\u0000${cleaned.toLowerCase()}`
    if (seen.has(key)) return
    seen.add(key)
    candidates.push({
      content: cleaned,
      scope,
      kind: scope === 'project' ? 'decision' : 'preference',
      projectPath: scope === 'project' ? projectPath : null,
      projectKey: scope === 'project' ? projectKey : null,
      createdAt: turn.at ?? session.updatedAt ?? new Date().toISOString(),
      source: {
        type: 'auto-extract',
        sessionId: session.id,
        ...(turn.turn !== undefined && turn.turn !== null ? { turn: String(turn.turn) } : {}),
      },
    })
  }

  for (const turn of session.turns) {
    if (candidates.length >= maxPerSession) break
    const userText = stripCodeBlocks(turn.user)
    if (userText.trim().length === 0) continue
    let pendingRemember = 0
    for (const rawLine of userText.split(/\r?\n/)) {
      if (candidates.length >= maxPerSession) break
      const line = rawLine.trim()
      if (line.length === 0) {
        pendingRemember = 0
        continue
      }
      if (PURE_REMEMBER_LINE_RE.test(line)) {
        pendingRemember = 4
        continue
      }
      const bullet = /^(?:[-*•]\s+|\d+[.)、]\s+)/.test(line)
      const sentences = splitSentences(line)
      for (const rawSentence of sentences) {
        if (candidates.length >= maxPerSession) break
        if (hasCue(rawSentence)) {
          addCandidate(rawSentence, turn)
        } else if (pendingRemember > 0 && !isQuestion(rawSentence)) {
          addCandidate(rawSentence, turn)
        }
      }
      if (pendingRemember > 0) {
        pendingRemember = bullet ? pendingRemember - 1 : 0
      }
    }
  }
  return candidates
}
