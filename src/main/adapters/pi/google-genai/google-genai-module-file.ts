/**
 * The Google GenAI SDK's place in a built app. Pi's Gemini and Vertex AI APIs build their client
 * with `@google/genai` (504 KiB in the main bundle, and the Google auth library it brings), which
 * only a Run on such a model needs. The main build keeps it out of the main bundle, which the
 * desktop app, the Session Host and every CLI command read and compile at startup, and emits it to
 * this file beside it (scripts/vite/main-lazy-modules.ts). Pi's import of `@google/genai` resolves
 * to google-genai-sdk.ts, which requires it.
 *
 * The build scripts import this module, so it imports nothing.
 */
export const GOOGLE_GENAI_MODULE_FILE_NAME = 'google-genai-module.js'

/**
 * What Pi imports from `@google/genai` (pi-ai's `dist/api/*.js`), by name, and what each is: the
 * stand-in exports exactly these, read from the emitted file's exports of the same names.
 */
export const GOOGLE_GENAI_SDK_IMPORTS = {
  GoogleGenAI: 'class',
  ResourceScope: 'enum',
  FinishReason: 'enum',
  FunctionCallingConfigMode: 'enum',
  ThinkingLevel: 'enum',
} as const
