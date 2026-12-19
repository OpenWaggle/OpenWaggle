/**
 * The TOML parser's place in a built app. OpenWaggle parses TOML only when it lists a project's
 * Cargo aliases or Hatch scripts, previews an MCP import from a Codex config, or imports a Codex
 * Agent, with `smol-toml` (9 modules). The main build keeps it out of the main bundle, which the
 * desktop app, the Session Host and every CLI command read and compile at startup, and emits it to
 * this file beside it (scripts/vite/file-format-lazy-modules.ts). It is required on the first parse
 * (toml.ts).
 *
 * The build scripts import this module, so it imports nothing.
 */
export const TOML_MODULE_FILE_NAME = 'toml-module.js'
