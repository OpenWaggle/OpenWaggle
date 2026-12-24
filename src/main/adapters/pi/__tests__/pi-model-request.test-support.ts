import { InMemoryCredentialStore } from '@earendil-works/pi-ai'
import { ModelRuntime } from '@earendil-works/pi-coding-agent'

/** One model request the way a Run sends it: Pi's provider code, on the global `fetch`. */
export async function askModel(baseUrl: string) {
  const modelRuntime = await ModelRuntime.create({
    credentials: new InMemoryCredentialStore(),
    refreshOnCreate: false,
  })
  modelRuntime.registerProvider('proxy-test', {
    name: 'Proxy test',
    baseUrl,
    apiKey: 'test-key',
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
  const model = modelRuntime.getModel('proxy-test', 'echo')
  if (model === undefined) throw new Error('The test provider has no model.')
  return modelRuntime.completeSimple(model, {
    messages: [{ role: 'user', content: 'hi', timestamp: Date.now() }],
  })
}
