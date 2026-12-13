// A Pi extension that registers an offline provider, with the id in the `.json` file beside it. The
// tests install it under `.js` names (a project's extension, a Pi package's, an npm package's under
// node_modules), so it has no type syntax.
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const { providerId } = JSON.parse(
  readFileSync(fileURLToPath(import.meta.url).replace(/\.[jt]s$/u, '.json'), 'utf8'),
)

/** Pi always passes its extension API; this default only gives `pi` a type without type syntax. */
const UNUSED_PI = { registerProvider: (_name = '', _provider = {}) => undefined }

export default function extension(pi = UNUSED_PI) {
  pi.registerProvider(String(providerId), {
    baseUrl: 'https://example.test/v1',
    apiKey: 'OPENWAGGLE_TEST_PROVIDER_API_KEY',
    api: 'openai-completions',
    models: [
      {
        id: 'offline-model',
        name: 'Offline Model',
        reasoning: false,
        input: ['text'],
        cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
        contextWindow: 128000,
        maxTokens: 4096,
      },
    ],
  })
}
