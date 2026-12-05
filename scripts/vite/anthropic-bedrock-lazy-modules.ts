import path from 'node:path'
import { ANTHROPIC_MODULE_FILE_NAME } from '../../src/main/adapters/pi/anthropic/anthropic-module-file'
import type { MainLazyModule } from './main-lazy-modules'
import { piAiDependencyDirectory } from './provider-sdk-lazy-modules'

/**
 * Two more SDKs Pi's provider APIs build their clients with, as main lazy modules
 * (`MainLazyModule` in main-lazy-modules.ts, which checks them where `MAIN_LAZY_MODULES` lists
 * them), the way provider-sdk-lazy-modules.ts keeps the OpenAI and Google SDKs.
 */

/** The Anthropic SDK (src/main/adapters/pi/anthropic/anthropic-module-file.ts). */
export const ANTHROPIC_LAZY_MODULE: MainLazyModule = {
  // Its entry for an ESM import, as Pi's Anthropic Messages module imports it.
  entry: path.join(piAiDependencyDirectory('@anthropic-ai/sdk'), 'index.mjs'),
  fileName: ANTHROPIC_MODULE_FILE_NAME,
  external: [],
  owns: ['@anthropic-ai/sdk'],
  replaces: {
    specifiers: ['@anthropic-ai/sdk'],
    loader: path.resolve('src/main/adapters/pi/anthropic/anthropic-sdk.ts'),
  },
}
