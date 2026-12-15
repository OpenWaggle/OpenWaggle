/**
 * Where a provider's own site makes API keys, for the **Get a key** link of Settings >
 * Connections and the first-run checklist (docs/specs/first-run-checklist.md). Pi's catalog has no
 * such link, so this is a list of pages, not of providers: a provider Pi does not report is never
 * shown, and one missing here simply has no link.
 */
const PROVIDER_API_KEY_PAGES: Readonly<Record<string, string>> = {
  anthropic: 'https://console.anthropic.com/settings/keys',
  openai: 'https://platform.openai.com/api-keys',
  google: 'https://aistudio.google.com/apikey',
  openrouter: 'https://openrouter.ai/keys',
  groq: 'https://console.groq.com/keys',
  deepseek: 'https://platform.deepseek.com/api_keys',
  mistral: 'https://console.mistral.ai/api-keys',
  xai: 'https://console.x.ai',
}

export function piProviderApiKeyPage(provider: string) {
  return Object.hasOwn(PROVIDER_API_KEY_PAGES, provider)
    ? PROVIDER_API_KEY_PAGES[provider]
    : undefined
}
