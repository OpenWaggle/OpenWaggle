/**
 * The place of Pi's provider APIs in a built app. pi-ai loads each API's request code with
 * `import()` on its first request (`api/<name>.lazy.js`), but the main bundle is one file, so the
 * desktop app, the Session Host and every CLI command read and compiled every provider's code at
 * startup. The main build emits the modules only those imports reach to this file beside the main
 * bundle (scripts/vite/pi-provider-apis-lazy-module.ts), and the process that first sends a
 * request through one of those APIs requires it then (pi-provider-apis-module.ts).
 *
 * The build scripts import this module, so it imports nothing of Pi.
 */
import { ANTHROPIC_SDK_IMPORTS } from '../anthropic/anthropic-module-file'
import { GOOGLE_GENAI_SDK_IMPORTS } from '../google-genai/google-genai-module-file'
import { OPENAI_SDK_IMPORTS } from '../openai/openai-module-file'

export const PI_PROVIDER_APIS_MODULE_FILE_NAME = 'pi-provider-apis-module.js'

/**
 * The packages Pi's provider APIs import, with the names they import from each, which the main
 * bundle holds as stand-ins that load each SDK's own lazy module (openai-sdk.ts, anthropic-sdk.ts,
 * google-genai-sdk.ts). The emitted file bundles none of them: it reads each from the main bundle
 * when it first imports it, so a process has one stand-in of each.
 */
export const PI_PROVIDER_APIS_SDK_IMPORTS: Readonly<Record<string, readonly string[]>> = {
  '@anthropic-ai/sdk': Object.keys(ANTHROPIC_SDK_IMPORTS),
  '@google/genai': Object.keys(GOOGLE_GENAI_SDK_IMPORTS),
  openai: Object.keys(OPENAI_SDK_IMPORTS),
}

export const PI_PROVIDER_APIS_PEER_PACKAGES = Object.keys(PI_PROVIDER_APIS_SDK_IMPORTS)

/** How the emitted file names a module of pi-ai's own that the main bundle keeps. */
export function piProviderApisPeerFile(file: string) {
  return `@earendil-works/pi-ai/dist/${file}`
}
