/**
 * The plist parser's place in a built app. OpenWaggle parses a property list only when a person
 * imports a TextMate theme or grammar written as one (syntax-resource-import-utils.ts), and `plist`
 * brings an XML DOM and an XML writer with it (`@xmldom/xmldom`, `xmlbuilder`; about 160 KiB). The
 * main build keeps them out of the main bundle, which the desktop app, the Session Host and every
 * CLI command read and compile at startup, and emits the parser to this file beside it
 * (scripts/vite/file-format-lazy-modules.ts). It is required on the first plist parse (plist.ts).
 *
 * The build scripts import this module, so it imports nothing.
 */
export const PLIST_MODULE_FILE_NAME = 'plist-module.js'
