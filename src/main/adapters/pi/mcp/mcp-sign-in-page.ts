/**
 * Opening MCP sign-in pages. Both places that open one go through here: the in-Run `/mcp` sign-in
 * (Pi's `openUrl`, which only receives the URL) and the Host-owned sign-in of Settings and the
 * CLI. Each page is checked against the server it signs in to (`checkMcpAuthorizationUrl`) before
 * the browser sees it.
 */
import type { McpServerEntry } from '@earendil-works/pi-coding-agent'
import { HostDesktopUiUnavailableError } from '../../../host-shell/desktop-ui'
import { createLogger } from '../../../logger'
import { openHostBrowserPage } from '../../../session-host/host-browser-page'
import { checkMcpAuthorizationUrl } from '../../mcp/credentials/mcp-authorization-url'
import { getOpenWaggleMcpCredentials } from './openwaggle-mcp-credentials'
import { mcpOAuthUrl } from './pi-mcp-server-oauth'

const logger = createLogger('mcp-sign-in')

function configuredMetadataUrl(entry: McpServerEntry) {
  return 'url' in entry.config ? entry.config.oauth?.authServerMetadataUrl : undefined
}

/** What OpenWaggle knows about where `entry` signs in, including what Pi discovered so far. */
export async function mcpAuthorizationOrigin(entry: McpServerEntry) {
  const serverUrl = mcpOAuthUrl(entry)
  if (!serverUrl) return undefined
  const state = await getOpenWaggleMcpCredentials().forServer(entry.name, serverUrl).load()
  const authServerMetadataUrl = configuredMetadataUrl(entry)
  const discovery = state?.discovery
  return {
    serverUrl,
    ...(authServerMetadataUrl === undefined ? {} : { authServerMetadataUrl }),
    ...(discovery === undefined ? {} : { discovery }),
    ...(state?.oauthState ? { oauthState: state.oauthState } : {}),
  }
}

/**
 * The authorization servers configured or discovered for `entry`: requests to them (discovery,
 * token refresh) may go to a private network or plain HTTP, as requests to the server may.
 */
export async function mcpAuthorizationServerUrls(entry: McpServerEntry) {
  const origin = await mcpAuthorizationOrigin(entry).catch(() => undefined)
  if (!origin) return []
  const discovery = origin.discovery
  const metadata = discovery?.authorizationServerMetadata
  return [
    origin.authServerMetadataUrl,
    discovery?.authorizationServerUrl,
    metadata?.issuer,
    metadata?.authorization_endpoint,
    metadata?.token_endpoint,
    metadata?.registration_endpoint,
  ].filter((value): value is string => typeof value === 'string')
}

/**
 * The server a sign-in page belongs to: the one whose pending sign-in issued the page's `state`.
 * Pi saves that state before it asks to open the page.
 */
async function originForPage(href: string, servers: readonly McpServerEntry[]) {
  const state = URL.canParse(href) ? new URL(href).searchParams.get('state') : null
  if (!state) return undefined
  for (const entry of servers) {
    const origin = await mcpAuthorizationOrigin(entry)
    if (origin?.oauthState === state) return origin
  }
  return undefined
}

/**
 * Where a Run's sign-in page goes when it was checked but not opened: a Host on Node with no
 * desktop app to open it, or a browser refused during automation. It gets the page to show the
 * person, as `showSignInPage` hands its page back, and never an unsafe page.
 */
export type RunSignInPageHandBack = (href: string) => void

/**
 * Pi's `openUrl` for a Run: opens only pages a configured server's sign-in issued, and hands a
 * page it could not open to `handBack` instead of only logging it (PR #640 review).
 */
export function createRunSignInOpener(
  servers: () => readonly McpServerEntry[],
  handBack: RunSignInPageHandBack,
) {
  return (href: string) => {
    void (async () => {
      const origin = await originForPage(href, servers())
      if (!origin) throw new Error('The MCP sign-in page does not belong to a pending sign-in.')
      const page = checkMcpAuthorizationUrl(href, origin)
      await openHostBrowserPage(page.href, 'mcp-sign-in').catch((error: unknown) => {
        handBack(
          error instanceof HostDesktopUiUnavailableError ? (error.url ?? page.href) : page.href,
        )
      })
    })().catch((error: unknown) => {
      logger.warn('Did not open the MCP sign-in page', {
        error: error instanceof Error ? error.message : String(error),
      })
    })
  }
}

/**
 * Hands a Run's unopened sign-in page to the person as a Run notice. With no Run to tell (Pi ran
 * no handler yet, or retired the context), the page's origin is logged: a Host on Node has already
 * printed the whole link to its standard error.
 */
export function handBackRunSignInPage(
  notify: (message: string, level: 'warning') => boolean,
  href: string,
) {
  const told = notify(
    `OpenWaggle could not open the MCP sign-in page. Open this link to sign in: ${href}`,
    'warning',
  )
  if (!told) {
    logger.warn('Could not hand the MCP sign-in page back to a Run', {
      origin: URL.canParse(href) ? new URL(href).origin : 'unparsable',
    })
  }
}

export type McpSignInPageOutcome =
  | { readonly kind: 'opened' }
  /** Safe, but the browser could not be opened (for example during automation): show the URL. */
  | { readonly kind: 'not-opened'; readonly href: string }
  | { readonly kind: 'refused'; readonly error: Error }

/** The Host-owned sign-in's page: checked against `entry`, then opened or handed back. */
export async function showSignInPage(entry: McpServerEntry, href: string) {
  const origin = await mcpAuthorizationOrigin(entry)
  if (!origin) {
    return {
      kind: 'refused',
      error: new Error('This server does not sign in with OAuth.'),
    } satisfies McpSignInPageOutcome
  }
  let page: URL
  try {
    page = checkMcpAuthorizationUrl(href, origin)
  } catch (error) {
    return {
      kind: 'refused',
      error: error instanceof Error ? error : new Error(String(error)),
    } satisfies McpSignInPageOutcome
  }
  try {
    await openHostBrowserPage(page.href, 'mcp-sign-in')
    return { kind: 'opened' } satisfies McpSignInPageOutcome
  } catch {
    return { kind: 'not-opened', href: page.href } satisfies McpSignInPageOutcome
  }
}
