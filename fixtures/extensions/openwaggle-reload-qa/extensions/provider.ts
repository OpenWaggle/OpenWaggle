import type { ExtensionAPI } from '@earendil-works/pi-coding-agent'

const CONTEXT_WINDOW_TOKENS = 128_000
const MAX_OUTPUT_TOKENS = 4096

export default function extension(pi: ExtensionAPI) {
  pi.registerProvider('openwaggle-reload-qa', {
    baseUrl: 'https://example.test/openwaggle-reload-qa/v1',
    apiKey: 'OPENWAGGLE_RELOAD_QA_API_KEY',
    api: 'openai-completions',
    models: [
      {
        id: 'fixture-model',
        name: 'Reload QA Fixture Model',
        reasoning: false,
        input: ['text'],
        cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
        contextWindow: CONTEXT_WINDOW_TOKENS,
        maxTokens: MAX_OUTPUT_TOKENS,
      },
    ],
  })
}
