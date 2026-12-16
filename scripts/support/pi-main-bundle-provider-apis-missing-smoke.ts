/**
 * Two requests through one of Pi's provider APIs in a bundle whose Pi provider APIs module
 * (pi-provider-apis-module-file.ts) was removed from beside it. The main build's stand-in for the
 * API is evaluated once, so both requests must fail with the same error, which names the missing
 * file: a stand-in that kept an empty object after its first failed load would fail the second
 * request with "stream is not a function" and hide why. Run in a process of its own, with the
 * file gone, by scripts/pi-main-bundle-smoke.ts. Nothing leaves the machine.
 */
import { PI_PROVIDER_APIS_MODULE_FILE_NAME } from '../../src/main/adapters/pi/provider-apis/pi-provider-apis-module-file'

const loadPiAi = () => import('@earendil-works/pi-ai/compat')
const loadPiModels = () => import('@earendil-works/pi-ai/providers/all')

/** Set by scripts/pi-main-bundle-smoke.ts for the run without the provider APIs module. */
export const PI_PROVIDER_APIS_MISSING_SMOKE_ENV = 'OPENWAGGLE_PI_SMOKE_PROVIDER_APIS_MISSING'

/** A port nothing listens on: the request must fail before it is sent. */
const UNUSED_LOCAL_URL = 'http://127.0.0.1:9/v1'

export async function checkMissingProviderApisFile() {
  const [piAi, { getBuiltinModels }] = await Promise.all([loadPiAi(), loadPiModels()])
  // An API the file holds (scripts/vite/pi-provider-apis-plan.ts); OpenAI's Responses API is not.
  const [catalogModel] = getBuiltinModels('deepseek')
  if (catalogModel?.api !== 'openai-completions') {
    throw new Error('Pi main bundle smoke: Pi lists no DeepSeek model on openai-completions.')
  }
  const model = { ...catalogModel, baseUrl: UNUSED_LOCAL_URL }
  const context = { messages: [{ role: 'user' as const, content: 'hello', timestamp: 0 }] }
  const errors: string[] = []
  for (let request = 0; request < 2; request += 1) {
    const answer = await piAi.complete(model, context, { apiKey: 'smoke', maxRetries: 0 })
    errors.push(answer.errorMessage ?? `no error (${answer.stopReason})`)
  }
  const [first, second] = errors
  if (first !== second || !first?.includes(PI_PROVIDER_APIS_MODULE_FILE_NAME)) {
    throw new Error(
      `Pi main bundle smoke: without ${PI_PROVIDER_APIS_MODULE_FILE_NAME} two requests failed with ${JSON.stringify(errors)}, not twice with the missing file's error.`,
    )
  }
  return `both requests failed with the missing file's error (${model.api})`
}
