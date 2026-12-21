/**
 * yauzl's place in a built app. OpenWaggle reads a zip archive with yauzl only when a person
 * attaches an Office document (attachment-office-archive-validation.ts), installs an MCP bundle
 * (registry-mcpb-archive.ts) or installs an extension from a `.zip` (safe-zip-extraction.ts). The
 * main build keeps it (about 25 KB and 4 modules, with `pend`) out of the main bundle, which the
 * desktop app, the Session Host and every CLI command read and compile at startup, and emits it to
 * this file beside it (scripts/vite/file-format-lazy-modules.ts).
 * It is required on the first archive read (yauzl.ts).
 *
 * The build scripts import this module, so it imports nothing.
 */
export const YAUZL_MODULE_FILE_NAME = 'yauzl-module.js'
