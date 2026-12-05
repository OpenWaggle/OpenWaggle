/**
 * The OpenAI SDK's place in a built app. Pi's OpenAI-compatible APIs (Responses, Chat
 * Completions, Azure OpenAI, OpenRouter images) build their client with `openai` (466 KiB in the
 * main bundle), which only a Run on such a model needs. The main build keeps it out of the main
 * bundle, which the desktop app, the Session Host and every CLI command read and compile at
 * startup, and emits it to this file beside it (scripts/vite/main-lazy-modules.ts). Pi's import of
 * `openai` resolves to openai-sdk.ts, which requires it.
 *
 * The build scripts import this module, so it imports nothing.
 */
export const OPENAI_MODULE_FILE_NAME = 'openai-module.js'

/**
 * What Pi imports from `openai` (pi-ai's `dist/api/*.js`), by name, and what each is: the stand-in
 * exports exactly these, read from the emitted file's exports of the same names.
 */
export const OPENAI_SDK_IMPORTS = { default: 'class', AzureOpenAI: 'class' } as const
