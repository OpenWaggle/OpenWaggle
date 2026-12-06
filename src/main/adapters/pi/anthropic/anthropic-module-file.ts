/**
 * The Anthropic SDK's place in a built app. Pi's Anthropic Messages API (Anthropic, Claude
 * subscriptions, GitHub Copilot's Claude models and other Anthropic-compatible endpoints) builds
 * its client with `@anthropic-ai/sdk` (246 KiB in the main bundle), which only a Run on such a
 * model needs. The main build keeps it out of the main bundle, which the desktop app, the Session
 * Host and every CLI command read and compile at startup, and emits it to this file beside it
 * (scripts/vite/anthropic-bedrock-lazy-modules.ts). Pi's import of `@anthropic-ai/sdk` resolves to
 * anthropic-sdk.ts, which requires it.
 *
 * The build scripts import this module, so it imports nothing.
 */
export const ANTHROPIC_MODULE_FILE_NAME = 'anthropic-module.js'

/**
 * What Pi imports from `@anthropic-ai/sdk` (pi-ai's `dist/api/*.js`), by name, and what each is:
 * the stand-in exports exactly these, read from the emitted file's exports of the same names.
 */
export const ANTHROPIC_SDK_IMPORTS = { default: 'class' } as const
