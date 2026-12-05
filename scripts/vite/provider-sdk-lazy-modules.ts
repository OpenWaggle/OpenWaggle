import { existsSync, realpathSync } from 'node:fs'
import { createRequire } from 'node:module'
import path from 'node:path'
import { OPENAI_MODULE_FILE_NAME } from '../../src/main/adapters/pi/openai/openai-module-file'

/**
 * The provider SDKs Pi's APIs build their clients with, as main lazy modules (`MainLazyModule` in
 * main-lazy-modules.ts, which checks them where `MAIN_LAZY_MODULES` lists them). Each is built from
 * the SDK's own entry, and Pi's import of the SDK resolves, in the main build only, to a stand-in
 * that requires the emitted file when Pi first needs the SDK. One file per SDK, so a Run on one
 * provider loads only its own.
 */

/**
 * The directory of a package Pi's provider APIs import, found as Node finds it from pi-ai's own
 * directory: the SDKs come with pi-ai, not as the app's dependencies, and do not export their
 * package.json.
 */
function piAiDependencyDirectory(name: string) {
  const piAiManifest = realpathSync(path.resolve('node_modules/@earendil-works/pi-ai/package.json'))
  const directory = (createRequire(piAiManifest).resolve.paths(name) ?? [])
    .map((nodeModules) => path.join(nodeModules, name))
    .find((candidate) => existsSync(path.join(candidate, 'package.json')))
  if (directory === undefined) {
    throw new Error(`${name} is not installed where @earendil-works/pi-ai resolves it.`)
  }
  return realpathSync(directory)
}

/** The OpenAI SDK (src/main/adapters/pi/openai/openai-module-file.ts). It imports no package. */
export const OPENAI_LAZY_MODULE = {
  // Its entry for an ESM import, as Pi's modules import it.
  entry: path.join(piAiDependencyDirectory('openai'), 'index.mjs'),
  fileName: OPENAI_MODULE_FILE_NAME,
  external: [],
  owns: ['openai'],
  replaces: {
    specifiers: ['openai'],
    loader: path.resolve('src/main/adapters/pi/openai/openai-sdk.ts'),
  },
}
