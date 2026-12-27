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
import { HIGHLIGHT_LANGUAGES_MODULE_FILE_NAME } from '../src/main/adapters/pi/highlight/highlight-languages-module-file'
import { JITI_MODULE_FILE_NAME } from '../src/main/adapters/pi/jiti/jiti-module-file'
import { OPENAI_MODULE_FILE_NAME } from '../src/main/adapters/pi/openai/openai-module-file'
import { GOOGLE_GENAI_MODULE_FILE_NAME } from '../src/main/adapters/pi/google-genai/google-genai-module-file'
import { WEB_ACCESS_MODULE_FILE_NAME } from '../src/main/adapters/pi/web-access/web-access-module-file'
import { UNDICI_MODULE_FILE_NAME } from '../src/main/adapters/undici/undici-module-file'
import { MCP_SERVER_SDK_MODULE_FILE_NAME } from '../src/main/mcp-server-sdk/mcp-server-sdk-module-file'
import { MCP_CLIENT_SDK_MODULE_FILE_NAME } from '../src/main/adapters/mcp/sdk/mcp-client-sdk-module-file'
import { HTTP_SERVER_MODULE_FILE_NAME } from '../src/main/adapters/http-server/http-server-module-file'
import { ANTHROPIC_MODULE_FILE_NAME } from '../src/main/adapters/pi/anthropic/anthropic-module-file'
import { AWS_SDK_MODULE_FILE_NAME } from '../src/main/adapters/pi/aws-sdk/aws-sdk-module-file'
import { PI_INTERACTIVE_MODULE_FILE_NAME } from '../src/main/adapters/pi/interactive/pi-interactive-module-file'
import { WORKSPACE_HANDOFF_MODULE_FILE_NAME } from '../src/main/adapters/git/workspace-handoff-module-file'
import { HOST_BROWSER_MODULE_FILE_NAME } from '../src/main/adapters/host-browser/host-browser-module-file'
import { NETWORK_PROXY_MODULE_FILE_NAME } from '../src/main/adapters/network-proxy/network-proxy-module-file'
import { PI_PROVIDER_APIS_MODULE_FILE_NAME } from '../src/main/adapters/pi/provider-apis/pi-provider-apis-module-file'
import { PLIST_MODULE_FILE_NAME } from '../src/main/adapters/plist/plist-module-file'
import { JSZIP_MODULE_FILE_NAME } from '../src/main/adapters/jszip/jszip-module-file'
import { MARKDOWN_PARSER_MODULE_FILE_NAME } from '../src/main/adapters/markdown-parser/markdown-parser-module-file'
import { YAUZL_MODULE_FILE_NAME } from '../src/main/adapters/yauzl/yauzl-module-file'
import { TOML_MODULE_FILE_NAME } from '../src/main/adapters/toml/toml-module-file'
import { FAST_GLOB_MODULE_FILE_NAME } from '../src/main/adapters/fast-glob/fast-glob-module-file'
import { WS_MODULE_FILE_NAME } from '../src/main/adapters/ws/ws-module-file'
import { GITHUB_CHANGE_REQUESTS_MODULE_FILE_NAME } from '../src/main/adapters/source-control/github-change-requests/github-change-requests-module-file'
import { TANSTACK_SOURCE_MODULE_FILE_NAME } from '../src/main/adapters/source-control/tanstack-source-module/tanstack-source-module-file'
import { GITLAB_MODULE_FILE_NAME } from '../src/main/adapters/source-control/gitlab-module/gitlab-module-file'
import { PULL_REQUEST_TOOLS_MODULE_FILE_NAME } from '../src/main/adapters/pi/pull-request-tools/pull-request-tools-module-file'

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
