/** One kind of secret: the pattern that finds it and the text that takes its place. */
export interface SecretRedactionRule<Kind extends string = string> {
  /** What was found, for a message that names it without quoting it. */
  readonly kind: Kind
  /** Global. */
  readonly pattern: RegExp
  /** `String.prototype.replace` replacement text. */
  readonly replacement: string
}

/**
 * The password of a URL, such as a proxy address (ADR 0107): `scheme://user:password@`, the user
 * name kept. The password runs to the last `@` of the authority, so one typed with an unencoded `@`,
 * `:` or `'` is hidden whole, and an `@` after a `/`, `?` or `#` (`localhost:5173/@vite/client`) is
 * a path's, never a password's end. A password with a raw `/`, `?` or `#` does not parse as a URL;
 * the proxy code shows no part of such an address. `"`, `<`, `>` and whitespace are never raw in a
 * URL, and a `'` before `,`, `;`, `)`, `]`, `}`, whitespace or the end closes a quoted string, so
 * compact JSON (`"http://localhost:4873","name":"@scope/pkg"`) and a list
 * (`['http://localhost:3000','@scope/pkg']`) keep their text; a password with one of them is not
 * matched, and shows. `git@host` has no password. The scan stays linear: each character is
 * looked at once more, for a `'`, and the bound of 2048 characters costs no more than one of 256.
 * On the worst text found, 16 scheme starts before each password with no `@`, its characters all
 * `'`, 1 MB takes about 55 ms on Node.js 26 (32 ms before the `'` rule) and 2 MB twice that.
 */
export const URL_PASSWORD_PATTERN =
  /\b([a-z][a-z0-9+.-]{0,31}:\/\/[^/\s:@"'<>]{0,128}):(?!\[REDACTED)(?:[^/?#\s"'<>]|'(?=[^,;)\]}\s])){1,2048}@/giu
export const URL_PASSWORD_REPLACEMENT = '$1:[REDACTED]@'

/** The secrets every redaction in OpenWaggle removes, in the order they apply. */
export const SECRET_REDACTION_RULES = [
  {
    kind: 'private-key',
    pattern: /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g,
    replacement: '[REDACTED_PRIVATE_KEY]',
  },
  {
    kind: 'bearer-token',
    pattern: /\bBearer\s+[A-Za-z0-9\-._~+/]+=*\b/gi,
    replacement: 'Bearer [REDACTED_TOKEN]',
  },
  {
    kind: 'api-key',
    pattern: /\b(sk-[A-Za-z0-9_-]{16,})\b/g,
    replacement: '[REDACTED_API_KEY]',
  },
  {
    /*
     * Every GitHub token: fine-grained (`github_pat_`), classic (`ghp_`), OAuth, user-to-server,
     * server-to-server and refresh (`gho_`, `ghu_`, `ghs_`, `ghr_`). No `\b` after it, so a token
     * followed by `_` or more word characters still goes.
     */
    kind: 'github-token',
    pattern: /\b(?:github_pat_[A-Za-z0-9_]{20,}|gh[opsur]_[A-Za-z0-9]{20,})/gu,
    replacement: '[REDACTED_GITHUB_TOKEN]',
  },
  {
    /*
     * The other source control hosts' tokens, in the one list the agent tools, the GitLab driver
     * and the change-request service read: GitLab's (`glpat-` and kin, `GR1348941` runner
     * registration; a routable one runs on through `.` segments, `glpat-<random>.01.<crc>`) and
     * TanStack Source's (`tsp_`, the agent's `tsa_`, a share link's `tsh_`, and `gfp_`, `gfa_`,
     * `gfj_` from before its rename). A token starts where no word character or `-` comes before
     * it, and its random tail holds a digit or a capital, as one of 20 random characters does with
     * near certainty: so `mona-glft-...`, `tsp_helper_function_name` and `tsp_xxxx.ts` are words.
     */
    kind: 'api-key',
    pattern:
      /(?<![\w-])(?:gl(?:pat|oas|dt|rt|ptt|cbt|imt|ft|soat|agent|ffct)-(?=[\w-]*[\dA-Z])[\w-]{20,}(?:\.[\w-]+)*|(?:GR1348941|(?:ts[pah]|gf[paj])_)(?=[\w-]*[\dA-Z])[\w-]{20,})/gu,
    replacement: '[REDACTED_TOKEN]',
  },
  {
    // gh's own header form, `Authorization: token <x>`: only an unbroken run, never a word of prose.
    kind: 'bearer-token',
    pattern: /\b(Authorization:\s*token\s+)[A-Za-z0-9_-]{20,}/giu,
    replacement: '$1[REDACTED_TOKEN]',
  },
  {
    kind: 'basic-credentials',
    pattern: /\bBasic\s+[A-Za-z0-9+/]{8,}=*/gi,
    replacement: 'Basic [REDACTED_CREDENTIALS]',
  },
  {
    kind: 'basic-credentials',
    pattern: URL_PASSWORD_PATTERN,
    replacement: URL_PASSWORD_REPLACEMENT,
  },
  {
    // Google API keys.
    kind: 'api-key',
    pattern: /\bAIza[0-9A-Za-z_-]{30,}\b/g,
    replacement: '[REDACTED_API_KEY]',
  },
  {
    // AWS access key ids.
    kind: 'access-key',
    pattern: /\b(AKIA|ASIA)[0-9A-Z]{16}\b/g,
    replacement: '[REDACTED_ACCESS_KEY]',
  },
  {
    /*
     * Labelled credentials: `x-api-key: ...`, `api_key=...`, `"token": "..."`, `password=...`,
     * whole environment-variable names such as `ANTHROPIC_API_KEY=...`, `AWS_SECRET_ACCESS_KEY=...`
     * or `NPM_TOKEN=...`, and prose such as `API key: ...`. The label must end with the credential
     * word, so `token_count=483` is left alone. Anchoring the run with `(?<![A-Za-z0-9_-])`
     * instead of `\b` keeps long hyphenated identifier runs linear: `\b` retries at every `-`.
     */
    kind: 'labelled-credential',
    pattern:
      /(?<![A-Za-z0-9_-])([A-Za-z0-9_-]*?(?:api[_ -]?key|access[_-]?token|refresh[_-]?token|auth[_-]?token|client[_-]?secret|secret[_-]?access[_-]?key|secret[_-]?key|secret|password|passwd|token))(["']?\s*[:=]\s*["']?)(?!\[REDACTED)[^\s"',;&]{6,}/gi,
    replacement: '$1$2[REDACTED]',
  },
] as const satisfies readonly SecretRedactionRule[]

/**
 * `value` with every match of `rules` replaced, in order, and the kinds of secret that were found,
 * each once, in rule order. Never returns or logs what was removed.
 */
export function redactSecrets<Kind extends string>(
  value: string,
  rules: readonly SecretRedactionRule<Kind>[],
) {
  let text = value
  const kinds = new Set<Kind>()
  for (const rule of rules) {
    const next = text.replace(rule.pattern, rule.replacement)
    if (next !== text) kinds.add(rule.kind)
    text = next
  }
  return { text, kinds: [...kinds] }
}

export function redactSensitiveText(value: string) {
  return redactSecrets(value, SECRET_REDACTION_RULES).text
}
