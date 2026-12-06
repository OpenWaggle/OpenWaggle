/**
 * undici's place in a built app. A secure MCP fetch, the web search fork's Gemini Web reader and
 * Pi's HTTP dispatcher code use `undici` (729 KiB in the main bundle), and none of them at startup.
 * The main build keeps it out of the main bundle, which the desktop app, the Session Host and every
 * CLI command read and compile at startup, and emits it to this file beside it
 * (scripts/vite/undici-lazy-module.ts). OpenWaggle's code loads it through undici.ts, and Pi's
 * import of `undici` resolves to adapters/pi/undici/pi-undici.ts, which loads it the same way, so a
 * process has one undici.
 *
 * The build scripts import this module, so it imports nothing.
 */
export const UNDICI_MODULE_FILE_NAME = 'undici-module.js'
