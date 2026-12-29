/**
 * Conservative local redaction for credential-shaped text. This is a privacy
 * guard for imported conversations, not a guarantee: users should still avoid
 * storing secrets in conversations. No text ever leaves the local process
 * because of this module.
 */

const TOKEN_RULES = [
  [/-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z0-9 ]*PRIVATE KEY-----/g, '[REDACTED_PRIVATE_KEY]'],
  [/\b(?:sk|rk|pk)-(?:live-|test-)?[A-Za-z0-9_-]{12,}\b/g, '[REDACTED_KEY]'],
  [/\bgh[pousr]_[A-Za-z0-9]{20,}\b/g, '[REDACTED_TOKEN]'],
  [/\bgithub_pat_[A-Za-z0-9_]{20,}\b/g, '[REDACTED_TOKEN]'],
  [/\bxox[baprs]-[A-Za-z0-9-]{10,}\b/g, '[REDACTED_TOKEN]'],
  [/\bAKIA[0-9A-Z]{16}\b/g, '[REDACTED_KEY]'],
  [/\bAIza[0-9A-Za-z_-]{30,}\b/g, '[REDACTED_KEY]'],
  [/\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/g, '[REDACTED_JWT]'],
  [/(\bBearer\s+)[A-Za-z0-9._~+/=-]{8,}/gi, '$1[REDACTED]'],
]

export const REDACTION_VERSION = 2

// Handles `password=...`, JSON-style `"password": "..."`, markdown code spans
// (`密码：`secret``), and Chinese labels while keeping the surrounding label.
const KV_RULE = /(["']?)((?:api[_-]?key|access[_-]?token|refresh[_-]?token|auth[_-]?token|password|passwd|pwd|secret|client[_-]?secret|private[_-]?key|密码|口令|密钥|令牌))(["']?)(\s*(?:=|:|：|是)\s*)(?:"([^"\r\n]{4,})"|'([^'\r\n]{4,})'|`([^`\r\n]{4,})`|([^\s"'`,;，；)\]}]{4,}))/gi

export function redactSecrets(text) {
  const source = String(text ?? '')
  let output = source
  for (const [pattern, replacement] of TOKEN_RULES) {
    output = output.replace(pattern, replacement)
  }
  output = output.replace(KV_RULE, (_match, leadingQuote, key, trailingQuote, separator) => `${leadingQuote}${key}${trailingQuote}${separator}[REDACTED]`)
  return { text: output, redacted: output !== source }
}

/** Find long hexadecimal strings that look like raw credentials. */
export function looksLikeOpaqueSecret(value) {
  const text = String(value ?? '').trim()
  return /^[A-Fa-f0-9]{40,}$/.test(text) || /^[A-Za-z0-9+/=_-]{48,}$/.test(text)
}
