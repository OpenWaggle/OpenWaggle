import type { ProviderInfo } from '@shared/types/llm'

/**
 * What only the dialog's Connect page orders and searches by. Lazy code only: the first load reads
 * the rest of the rule (first-run-model.ts) and hands it over in FIRST_RUN_HOST.
 */
export const FIRST_RUN_API_KEY_ORDER = ['anthropic', 'openai', 'google', 'openrouter']
/** How many API key providers the dialog suggests before **Show all**. */
export const FIRST_RUN_API_KEY_PROVIDER_LIMIT = 4

/** Whether `provider` matches a search of the full provider list, by name or Pi's id. */
export function providerMatchesSearch(provider: ProviderInfo, search: string) {
  const query = search.trim().toLocaleLowerCase()
  return (
    query.length === 0 ||
    provider.displayName.toLocaleLowerCase().includes(query) ||
    provider.provider.toLocaleLowerCase().includes(query)
  )
}
