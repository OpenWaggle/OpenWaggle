/**
 * packaged-app:smoke's check of the main bundle's lazy modules (scripts/vite/main-lazy-modules.ts):
 * the packaged Electron, run as Node, requires each from the main directory inside `app.asar`, as
 * the main bundle does when it first needs one. A file that is in the archive but does not load
 * there would otherwise show only as a Session with no web search, no extension loaded from a
 * file, a Run on an OpenAI, Google, Anthropic or Amazon Bedrock model that fails, highlighting
 * that never learns more than 21 languages, a syntax import, Session export, Office attachment,
 * MCP bundle install or Codex import that fails, Cargo and Hatch tasks that never show, file mentions that find no file, a
 * Session whose messages' images and links are never found, a GitHub pull request that never
 * loads, or an agent whose pull request tools fail on every call.
 */
import { createRequire } from 'node:module'
import path from 'node:path'
import {
  ANTHROPIC_MODULE_FILE_NAME,
  AWS_SDK_MODULE_FILE_NAME,
  FAST_GLOB_MODULE_FILE_NAME,
  GITHUB_CHANGE_REQUESTS_MODULE_FILE_NAME,
  GITLAB_MODULE_FILE_NAME,
  GOOGLE_GENAI_MODULE_FILE_NAME,
  HIGHLIGHT_LANGUAGES_MODULE_FILE_NAME,
  HOST_BROWSER_MODULE_FILE_NAME,
  HTTP_SERVER_MODULE_FILE_NAME,
  JITI_MODULE_FILE_NAME,
  JSZIP_MODULE_FILE_NAME,
  MARKDOWN_PARSER_MODULE_FILE_NAME,
  MCP_CLIENT_SDK_MODULE_FILE_NAME,
  MCP_SERVER_SDK_MODULE_FILE_NAME,
  NETWORK_PROXY_MODULE_FILE_NAME,
  OPENAI_MODULE_FILE_NAME,
  PI_INTERACTIVE_MODULE_FILE_NAME,
  PI_PROVIDER_APIS_MODULE_FILE_NAME,
  PLIST_MODULE_FILE_NAME,
  PULL_REQUEST_TOOLS_MODULE_FILE_NAME,
  TANSTACK_SOURCE_MODULE_FILE_NAME,
  TOML_MODULE_FILE_NAME,
  UNDICI_MODULE_FILE_NAME,
  WEB_ACCESS_MODULE_FILE_NAME,
  WORKSPACE_HANDOFF_MODULE_FILE_NAME,
  WS_MODULE_FILE_NAME,
  YAUZL_MODULE_FILE_NAME,
} from '../src/main/utils/main-lazy-module-file-names'

/** Requiring them takes tens of milliseconds; a loaded CI runner gets far more. */
export const LAZY_MODULES_PROBE_TIMEOUT_MS = 30_000

/**
 * Each lazy module file and the function its loader in the main bundle reads from it, a dotted path
 * for a function on an exported object (`core.highlight`). The probe is bundled to run in the
 * packaged app, so it cannot read the build's list itself; a unit test keeps the two equal.
 */
export const LAZY_MODULE_PROBE_EXPORTS = [
  { fileName: WEB_ACCESS_MODULE_FILE_NAME, exportName: 'loadWebAccess' },
  { fileName: JITI_MODULE_FILE_NAME, exportName: 'createJiti' },
  { fileName: OPENAI_MODULE_FILE_NAME, exportName: 'default' },
  { fileName: GOOGLE_GENAI_MODULE_FILE_NAME, exportName: 'GoogleGenAI' },
  { fileName: HIGHLIGHT_LANGUAGES_MODULE_FILE_NAME, exportName: 'core.highlight' },
  { fileName: UNDICI_MODULE_FILE_NAME, exportName: 'Agent' },
  { fileName: MCP_SERVER_SDK_MODULE_FILE_NAME, exportName: 'McpServer' },
  { fileName: MCP_CLIENT_SDK_MODULE_FILE_NAME, exportName: 'parseJSONRPCMessage' },
  { fileName: HTTP_SERVER_MODULE_FILE_NAME, exportName: 'loadHttpServer' },
  { fileName: ANTHROPIC_MODULE_FILE_NAME, exportName: 'default' },
  { fileName: AWS_SDK_MODULE_FILE_NAME, exportName: 'BedrockRuntimeClient' },
  { fileName: PI_INTERACTIVE_MODULE_FILE_NAME, exportName: 'loadPiInteractive' },
  { fileName: WORKSPACE_HANDOFF_MODULE_FILE_NAME, exportName: 'loadWorkspaceHandoff' },
  { fileName: HOST_BROWSER_MODULE_FILE_NAME, exportName: 'loadHostBrowser' },
  { fileName: NETWORK_PROXY_MODULE_FILE_NAME, exportName: 'loadNetworkProxy' },
  { fileName: PI_PROVIDER_APIS_MODULE_FILE_NAME, exportName: 'loadPiProviderApi' },
  { fileName: PLIST_MODULE_FILE_NAME, exportName: 'parse' },
  { fileName: JSZIP_MODULE_FILE_NAME, exportName: 'JSZip' },
  { fileName: MARKDOWN_PARSER_MODULE_FILE_NAME, exportName: 'parseMarkdown' },
  { fileName: YAUZL_MODULE_FILE_NAME, exportName: 'fromBuffer' },
  { fileName: TOML_MODULE_FILE_NAME, exportName: 'parse' },
  { fileName: FAST_GLOB_MODULE_FILE_NAME, exportName: 'loadFastGlob' },
  { fileName: WS_MODULE_FILE_NAME, exportName: 'WebSocket' },
  {
    fileName: GITHUB_CHANGE_REQUESTS_MODULE_FILE_NAME,
    exportName: 'loadGithubChangeRequests',
  },
  { fileName: TANSTACK_SOURCE_MODULE_FILE_NAME, exportName: 'loadTanstackSource' },
  { fileName: GITLAB_MODULE_FILE_NAME, exportName: 'loadGitlab' },
  { fileName: PULL_REQUEST_TOOLS_MODULE_FILE_NAME, exportName: 'loadPullRequestTools' },
] as const

const requireFile = createRequire(import.meta.url)

function loadedModule(file: string) {
  try {
    const loaded: unknown = requireFile(file)
    return loaded
  } catch (error) {
    throw new Error(
      `Main lazy module ${file} did not load: ${error instanceof Error ? error.message : String(error)}`,
      { cause: error },
    )
  }
}

/**
 * Requires every lazy module in `mainDirectory`, which runs its top level (for jiti, all of
 * Babel's setup), and checks it exposes the function its loader reads.
 */
export function assertMainLazyModulesLoad(mainDirectory: string) {
  for (const { fileName, exportName } of LAZY_MODULE_PROBE_EXPORTS) {
    const file = path.join(mainDirectory, fileName)
    const exported = exportName
      .split('.')
      .reduce<unknown>(
        (value, key) =>
          typeof value === 'object' && value !== null ? Reflect.get(value, key) : undefined,
        loadedModule(file),
      )
    if (typeof exported !== 'function') {
      throw new Error(`Main lazy module ${file} has no ${exportName} function.`)
    }
  }
}
