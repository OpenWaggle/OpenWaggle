/**
 * `openai` in the main bundle: the main build resolves Pi's imports of it here
 * (scripts/vite/main-lazy-modules.ts), so the bundle holds no OpenAI SDK. Each export is the SDK
 * class of the same name in the emitted file, which loads when Pi first constructs a client, not
 * when Pi imports the class: pi-coding-agent's compaction imports Pi's OpenAI Responses module up
 * front, so every Session imports it, whatever its provider.
 *
 * It exports what Pi imports (OPENAI_SDK_IMPORTS): an import of any other name fails the main build.
 */
import { lazyProviderSdkClass } from '../provider-sdk-module'
import { loadOpenAiModule } from './openai-module'

let loaded: ReturnType<typeof loadOpenAiModule> | undefined

function openAiModule() {
  loaded ??= loadOpenAiModule()
  return loaded
}

export default lazyProviderSdkClass(() => openAiModule().default)

export const AzureOpenAI = lazyProviderSdkClass(() => openAiModule().AzureOpenAI)
