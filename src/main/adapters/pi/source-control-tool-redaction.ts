import { redactSensitiveText } from '@shared/utils/redact'

/** `scheme://user:secret@` inside any text; a username alone can be a token. */
const URL_USERINFO = /\b([a-z][a-z0-9+.-]*:\/\/)[^/\s@]+@/giu
/**
 * GitHub (`gho_`, `ghu_`, `ghs_`, `ghr_`, `ghp_`), GitLab (`glpat-` and kin) and TanStack Source
 * tokens: `tsp_`, and `gfp_`, `gfa_`, `gfj_` from before its rename, which still work.
 */
const PROVIDER_TOKENS =
  /\b(?:gh[opsur]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,}|gl(?:pat|oas|dt|rt|ptt|cbt|imt|ft|soat|agent)-[A-Za-z0-9_-]{20,}|(?:tsp|gf[paj])_[A-Za-z0-9_-]{20,})/gu

/** CLI or git text with every credential it might carry removed, before it reaches the model. */
export function redactSourceControlText(text: string) {
  return redactSensitiveText(
    text.replace(URL_USERINFO, '$1').replace(PROVIDER_TOKENS, '[REDACTED_TOKEN]'),
  )
}

/**
 * The longest host text a tool gives the model in one field. A failure quotes its host's words (a
 * GitLab message, glab's stderr, a GraphQL error list), which no driver bounds the same way.
 */
const HOST_TEXT_CHARACTERS = 2_000

/** `text` cut to `limit` characters, saying how much was cut. */
export function clipped(text: string, limit: number) {
  if (text.length <= limit) return text
  return `${text.slice(0, limit)}... [${String(text.length - limit)} more characters cut]`
}

/** Host text a tool answers with (a failure, a reason, a notice): without credentials, and cut. */
export function redactedHostText(text: string) {
  return clipped(redactSourceControlText(text), HOST_TEXT_CHARACTERS)
}

/** A remote URL without its userinfo, such as `https://token@host/...`. */
export function redactRemoteUrl(url: string) {
  if (!URL.canParse(url)) return redactSourceControlText(url)
  const parsed = new URL(url)
  if (!parsed.username && !parsed.password) return redactSourceControlText(url)
  parsed.username = ''
  parsed.password = ''
  return redactSourceControlText(parsed.toString())
}
