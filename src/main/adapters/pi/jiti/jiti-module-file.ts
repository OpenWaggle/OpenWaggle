/**
 * jiti's place in a built app. Pi loads an extension from a file through jiti and its Babel
 * transform (about 1.6 MB), which only a Session that loads such an extension needs. The main
 * build keeps them out of the main bundle, which the desktop app, the Session Host and every CLI
 * command read and compile at startup, and emits them to this file beside it
 * (scripts/vite/main-lazy-modules.ts). Pi's import of jiti resolves to jiti-static.ts, which
 * requires it.
 *
 * The build scripts import this module, so it imports nothing.
 */
export const JITI_MODULE_FILE_NAME = 'jiti-module.js'
