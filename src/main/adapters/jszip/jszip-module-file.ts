/**
 * JSZip's place in a built app. OpenWaggle reads or writes a zip archive only when a person imports
 * a VS Code extension's themes and grammars from a `.vsix` (syntax-vscode-extension-import.ts) or
 * exports a Session bundle (session-export-bundle.ts), and JSZip brings its own deflate and stream
 * packages (`pako`, `readable-stream`, `lie`; about 130 KiB). The main build keeps them out of the
 * main bundle, which the desktop app, the Session Host and every CLI command read and compile at
 * startup, and emits JSZip to this file beside it (scripts/vite/file-format-lazy-modules.ts). It
 * is required on the first archive read or write (jszip.ts).
 *
 * The build scripts import this module, so it imports nothing.
 */
export const JSZIP_MODULE_FILE_NAME = 'jszip-module.js'
