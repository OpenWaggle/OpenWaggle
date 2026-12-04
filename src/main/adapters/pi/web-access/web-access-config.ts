/**
 * The settings OpenWaggle gives its web search fork, `@openwaggle/web-access` (ADR 0076), in place
 * of the `web-search.json` a Pi user writes. The fork reads nothing else: no `web-search.json` and
 * no environment variable. For now they are fixed; Settings and the secret store supply `keys` and
 * the choices below later (#577).
 */
export interface OpenWaggleWebSearchInput {
  /** Service keys by the fork's setting name, such as `exaApiKey`. */
  readonly keys?: Readonly<Record<string, string>>
}

/**
 * Automatic search: OpenAI's hosted search when the Session's model runs on a ChatGPT sign-in,
 * Exa's keyless endpoint otherwise. The fork's `auto` tries them in that order and needs no key.
 */
const AUTOMATIC_SEARCH_PROVIDERS = ['openai', 'exa']
/** The fork's commands open its review window or manage its settings files and browser cookies. */
const COMMANDS = ['websearch', 'curator', 'search', 'google-account']

/**
 * A key the fork reads as a literal. It reads `$NAME` as an environment variable and `!command`
 * as a command to run, and `$` escapes both.
 */
function literalKey(value: string) {
  return value.startsWith('$') || value.startsWith('!') ? `$${value}` : value
}

function literalKeys(keys: Readonly<Record<string, string>>) {
  const literal: Record<string, string> = {}
  for (const [name, value] of Object.entries(keys)) literal[name] = literalKey(value)
  return literal
}

const COMMANDS_OFF: Readonly<Record<string, { readonly enabled: false }>> = Object.fromEntries(
  COMMANDS.map((command) => [command, { enabled: false }] as const),
)

export function openWaggleWebSearchConfig(input: OpenWaggleWebSearchInput = {}) {
  return {
    provider: 'auto',
    webSearch: { allowedProviders: AUTOMATIC_SEARCH_PROVIDERS },
    // Retrieval only: no summaries, page answers, query rewrites or any other model call the fork
    // would make, so no review window either. OpenAI may still answer a search.
    retrievalOnly: { allowSearchProviders: ['openai'] },
    commands: COMMANDS_OFF,
    // OpenWaggle declares the tools as on-demand tools (web-access-extension.ts), so the fork
    // registers no `web_enable` and leaves their activation alone.
    toolExposure: 'deferred',
    toolActivation: 'none',
    allowBrowserCookies: false,
    // Page reading stays on this machine: no hosted page reader receives the URL.
    fetchRouting: { allowRemoteHostedProviders: false },
    ...literalKeys(input.keys ?? {}),
  }
}
