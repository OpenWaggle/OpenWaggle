/** Files the Pi main bundle smoke builds beside its bundle (scripts/pi-main-bundle-smoke.ts). */

/** The smoke's stdio MCP server (pi-main-bundle-smoke-mcp-server.ts), started by path. */
export const PI_MAIN_BUNDLE_SMOKE_MCP_SERVER = {
  entry: 'scripts/support/pi-main-bundle-smoke-mcp-server.ts',
  fileName: 'pi-main-bundle-smoke-mcp-server.js',
} as const

/**
 * The extension written in TypeScript the smoke loads from a file (copied unchanged), which only
 * jiti's Babel transform can load (pi-main-bundle-extension-file-smoke.ts).
 */
export const PI_MAIN_BUNDLE_SMOKE_EXTENSION = {
  source: 'tests/fixtures/pi-extensions/typescript-tool.ts',
  fileName: 'pi-main-bundle-smoke-extension.ts',
  toolName: 'typescript_tool',
} as const

/**
 * The extension that uses Pi's terminal UI (copied unchanged), whose modules are in a file of
 * their own beside the bundle (pi-main-bundle-pi-interactive-smoke.ts).
 */
export const PI_MAIN_BUNDLE_SMOKE_TERMINAL_UI_EXTENSION = {
  source: 'tests/fixtures/pi-extensions/terminal-ui-tool.ts',
  fileName: 'pi-main-bundle-smoke-terminal-ui-extension.ts',
  toolName: 'terminal_ui_tool',
} as const

/**
 * The process whose first use of fetch or undici is the main bundle's undici loader
 * (pi-main-bundle-undici-first-entry.ts), a script of its own: evaluating the smoke bundle loads
 * Node's fetch, so its process cannot show which of the two the loader loads first.
 */
export const PI_MAIN_BUNDLE_SMOKE_UNDICI_FIRST = {
  entry: 'scripts/support/pi-main-bundle-undici-first-entry.ts',
  fileName: 'pi-main-bundle-undici-first.js',
} as const
