// A project's Pi extension that registers a backend at the `baseUrl` in the `.json` file beside it
// and a virtual model that routes to it, and touches `sessionStartedFile` when a session starts.
import type { ExtensionAPI } from '@earendil-works/pi-coding-agent'
import { readFileSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

interface Values {
  readonly baseUrl: string
  readonly sessionStartedFile: string
}

function isValues(value: unknown): value is Values {
  return (
    typeof value === 'object' &&
    value !== null &&
    typeof Reflect.get(value, 'baseUrl') === 'string' &&
    typeof Reflect.get(value, 'sessionStartedFile') === 'string'
  )
}

const values: unknown = JSON.parse(
  readFileSync(fileURLToPath(import.meta.url).replace(/\.ts$/u, '.json'), 'utf8'),
)
if (!isValues(values)) throw new Error('qa-router needs a baseUrl and a sessionStartedFile.')
const { baseUrl, sessionStartedFile } = values

export default function extension(pi: ExtensionAPI) {
  pi.registerProvider('qa-backend', {
    baseUrl,
    apiKey: 'qa-backend-key',
    api: 'openai-completions',
    models: [
      {
        id: 'echo',
        name: 'Echo',
        reasoning: false,
        input: ['text'],
        cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
        contextWindow: 8000,
        maxTokens: 400,
      },
    ],
  })
  // The Title runtime binds extensions but never starts a session.
  pi.on('session_start', () => {
    writeFileSync(sessionStartedFile, '1')
  })
  pi.registerVirtualModel({
    provider: 'qarouter',
    id: 'auto',
    name: 'QA Auto Router',
    route(_request, ctx) {
      const model = ctx.modelRegistry.find('qa-backend', 'echo')
      if (!model) throw new Error('The qa-backend provider has no echo model.')
      return { model, thinkingLevel: 'off' }
    },
  })
}
