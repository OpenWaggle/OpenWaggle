import path from 'node:path'
import { ANTHROPIC_MODULE_FILE_NAME } from '../../src/main/adapters/pi/anthropic/anthropic-module-file'
import {
  AWS_SDK_IMPORTS,
  AWS_SDK_MODULE_FILE_NAME,
} from '../../src/main/adapters/pi/aws-sdk/aws-sdk-module-file'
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

const AWS_SDK_PACKAGES = Object.keys(AWS_SDK_IMPORTS)

/**
 * How the AWS SDK module's entry names a package Pi's Bedrock module imports. The packages are
 * Pi's dependencies, not the app's, so neither TypeScript nor the build finds them by name from
 * the app's source: TypeScript reads them as declared in pi-ai-dependencies.d.ts, and the build
 * resolves them with `PI_AI_DEPENDENCY_ALIAS`.
 */
export function piAiDependencySpecifier(name: string) {
  return `pi-ai-dependency:${name}`
}

/**
 * Each package the AWS SDK module's entry names, resolved to the directory Pi's own import of it
 * resolves to. They are aliases of the main build (electron.vite.config.ts), which the builds of
 * its lazy modules inherit (`mainLazyModulesPlugin`); nothing in the main bundle names them.
 */
export const PI_AI_DEPENDENCY_ALIAS = Object.fromEntries(
  AWS_SDK_PACKAGES.map((name) => [piAiDependencySpecifier(name), piAiDependencyDirectory(name)]),
)

/**
 * The AWS SDK (src/main/adapters/pi/aws-sdk/aws-sdk-module-file.ts) with the proxy agents Pi's
 * Bedrock module imports beside it, which nothing else in the main bundle imports: one file, since
 * the packages share the SDK's core. Pi's Bedrock module itself stays in the main bundle, which
 * holds the modules it shares with the rest of pi-ai, and the app loads it on the first Bedrock
 * request (pi-bundled-bedrock.ts).
 */
export const AWS_SDK_LAZY_MODULE: MainLazyModule = {
  entry: path.resolve('src/main/adapters/pi/aws-sdk/aws-sdk-module-entry.ts'),
  fileName: AWS_SDK_MODULE_FILE_NAME,
  external: [],
  // The packages Pi imports, and the AWS SDK's core, which every one of its clients holds.
  owns: [...AWS_SDK_PACKAGES, '@aws-sdk/core', '@aws-sdk/nested-clients', '@smithy/core'],
  replaces: {
    specifiers: AWS_SDK_PACKAGES,
    loader: path.resolve('src/main/adapters/pi/aws-sdk/aws-sdk.ts'),
  },
}
