/**
 * The files the main build emits beside the main bundle, one for each lazy module
 * (`scripts/vite/main-lazy-modules.ts`), by the name the code that loads one joins to its own
 * folder. They are one list, not a constant beside each loader: a module that holds only a file
 * name still counts among those every process starts with, and costs each bundle its wrapper.
 *
 * The build scripts import this module, so it imports nothing.
 */

/** See `anthropic-module-file.ts`. */
export const ANTHROPIC_MODULE_FILE_NAME = 'anthropic-module.js'

/** See `aws-sdk-module-file.ts`. */
export const AWS_SDK_MODULE_FILE_NAME = 'aws-sdk-module.js'

/** See `fast-glob-module-file.ts`. */
export const FAST_GLOB_MODULE_FILE_NAME = 'fast-glob-module.js'

/** See `github-change-requests-module-file.ts`. */
export const GITHUB_CHANGE_REQUESTS_MODULE_FILE_NAME = 'github-change-requests-module.js'

/** See `gitlab-module-file.ts`. */
export const GITLAB_MODULE_FILE_NAME = 'gitlab-module.js'

/** See `google-genai-module-file.ts`. */
export const GOOGLE_GENAI_MODULE_FILE_NAME = 'google-genai-module.js'

/** See `highlight-languages-module-file.ts`. */
export const HIGHLIGHT_LANGUAGES_MODULE_FILE_NAME = 'highlight-languages-module.js'

/** See `host-browser-module-file.ts`. */
export const HOST_BROWSER_MODULE_FILE_NAME = 'host-browser-module.js'

/** See `http-server-module-file.ts`. */
export const HTTP_SERVER_MODULE_FILE_NAME = 'http-server-module.js'

/**
 * jiti's place in a built app. Pi loads an extension from a file through jiti and its Babel
 * transform (1.7 MB), which only a Session that loads such an extension needs. The main
 * build keeps them out of the main bundle, which the desktop app, the Session Host and every CLI
 * command read and compile at startup, and emits them to this file beside it
 * (scripts/vite/main-lazy-modules.ts). Pi's import of jiti resolves to jiti-static.ts, which
 * requires it.
 */
export const JITI_MODULE_FILE_NAME = 'jiti-module.js'

/**
 * JSZip's place in a built app. OpenWaggle reads or writes a zip archive only when a person imports
 * a VS Code extension's themes and grammars from a `.vsix` (syntax-vscode-extension-import.ts) or
 * exports a Session bundle (session-export-bundle.ts), and JSZip brings its own deflate and stream
 * packages (`pako`, `readable-stream`, `lie`; about 130 KiB). The main build keeps them out of the
 * main bundle, which the desktop app, the Session Host and every CLI command read and compile at
 * startup, and emits JSZip to this file beside it (scripts/vite/file-format-lazy-modules.ts). It
 * is required on the first archive read or write (jszip.ts).
 */
export const JSZIP_MODULE_FILE_NAME = 'jszip-module.js'

/**
 * The Markdown parser's place in a built app. OpenWaggle parses Markdown in the main process only
 * to find the images and links a Session's messages name (session-resource-markdown-extraction.ts),
 * with remark's parser: `unified`, `remark-parse` and the micromark and mdast packages they bring
 * (about 120 KB and 78 modules, the HTML entity table among them). The main build keeps them out
 * of the main bundle, which the desktop app, the Session Host and every CLI command read and
 * compile at startup, and emits the parser to this file beside it
 * (scripts/vite/file-format-lazy-modules.ts). It is required on the first parse (markdown-parser.ts).
 */
export const MARKDOWN_PARSER_MODULE_FILE_NAME = 'markdown-parser-module.js'

/** See `mcp-client-sdk-module-file.ts`. */
export const MCP_CLIENT_SDK_MODULE_FILE_NAME = 'mcp-client-sdk-module.js'

/** See `mcp-server-sdk-module-file.ts`. */
export const MCP_SERVER_SDK_MODULE_FILE_NAME = 'mcp-server-sdk-module.js'

/** See `network-proxy-module-file.ts`. */
export const NETWORK_PROXY_MODULE_FILE_NAME = 'network-proxy-module.js'

/** See `openai-module-file.ts`. */
export const OPENAI_MODULE_FILE_NAME = 'openai-module.js'

/** See `pi-interactive-module-file.ts`. */
export const PI_INTERACTIVE_MODULE_FILE_NAME = 'pi-interactive-module.js'

/** See `pi-provider-apis-module-file.ts`. */
export const PI_PROVIDER_APIS_MODULE_FILE_NAME = 'pi-provider-apis-module.js'

/**
 * The plist parser's place in a built app. OpenWaggle parses a property list only when a person
 * imports a TextMate theme or grammar written as one (syntax-resource-import-utils.ts), and `plist`
 * brings an XML DOM and an XML writer with it (`@xmldom/xmldom`, `xmlbuilder`; about 160 KiB). The
 * main build keeps them out of the main bundle, which the desktop app, the Session Host and every
 * CLI command read and compile at startup, and emits the parser to this file beside it
 * (scripts/vite/file-format-lazy-modules.ts). It is required on the first plist parse (plist.ts).
 */
export const PLIST_MODULE_FILE_NAME = 'plist-module.js'

/** See `pull-request-tools-module-file.ts`. */
export const PULL_REQUEST_TOOLS_MODULE_FILE_NAME = 'pull-request-tools-module.js'

/** See `tanstack-source-module-file.ts`. */
export const TANSTACK_SOURCE_MODULE_FILE_NAME = 'tanstack-source-module.js'

/**
 * The TOML parser's place in a built app. OpenWaggle parses TOML only when it lists a project's
 * Cargo aliases or Hatch scripts, previews an MCP import from a Codex config, or imports a Codex
 * Agent, with `smol-toml` (9 modules). The main build keeps it out of the main bundle, which the
 * desktop app, the Session Host and every CLI command read and compile at startup, and emits it to
 * this file beside it (scripts/vite/file-format-lazy-modules.ts). It is required on the first parse
 * (toml.ts).
 */
export const TOML_MODULE_FILE_NAME = 'toml-module.js'

/**
 * undici's place in a built app. A secure MCP fetch, the web search fork's Gemini Web reader and
 * Pi's HTTP dispatcher code use `undici` (729 KiB in the main bundle), and none of them at startup.
 * The main build keeps it out of the main bundle, which the desktop app, the Session Host and every
 * CLI command read and compile at startup, and emits it to this file beside it
 * (scripts/vite/undici-lazy-module.ts). OpenWaggle's code loads it through undici.ts, and Pi's
 * import of `undici` resolves to adapters/pi/undici/pi-undici.ts, which loads it the same way, so a
 * process has one undici.
 */
export const UNDICI_MODULE_FILE_NAME = 'undici-module.js'

/** See `web-access-module-file.ts`. */
export const WEB_ACCESS_MODULE_FILE_NAME = 'web-access-module.js'

/** See `workspace-handoff-module-file.ts`. */
export const WORKSPACE_HANDOFF_MODULE_FILE_NAME = 'workspace-handoff-module.js'

/**
 * The `ws` package's place in a built app. Only the legacy MCP WebSocket transport
 * (websocket-transport.ts) and Effect's Node HTTP server (http-server-module.ts, for
 * `openwaggle mcp serve`) use `ws`. The main build keeps it out of the main bundle, which the
 * desktop app, the Session Host and every CLI command read and compile at startup, and emits it to
 * this file beside it (scripts/vite/ws-lazy-module.ts). Both callers load it on first use (ws.ts).
 */
export const WS_MODULE_FILE_NAME = 'ws-module.js'

/**
 * yauzl's place in a built app. OpenWaggle reads a zip archive with yauzl only when a person
 * attaches an Office document (attachment-office-archive-validation.ts), installs an MCP bundle
 * (registry-mcpb-archive.ts) or installs an extension from a `.zip` (safe-zip-extraction.ts). The
 * main build keeps it (about 25 KB and 4 modules, with `pend`) out of the main bundle, which the
 * desktop app, the Session Host and every CLI command read and compile at startup, and emits it to
 * this file beside it (scripts/vite/file-format-lazy-modules.ts).
 * It is required on the first archive read (yauzl.ts).
 */
export const YAUZL_MODULE_FILE_NAME = 'yauzl-module.js'
