/**
 * Page-view and download-click beacons for openwaggle.ai, described in the Website section of
 * docs/specs/usage-statistics-fields.md. The site sets no cookies and uses no storage: each
 * beacon carries only the page path, the referring origin and the link's UTM tags, and nothing
 * is sent when the browser asks not to be tracked. Copying an install command with a docs Copy
 * button counts as a download click too, since that command is how most macOS and Linux installs
 * start; only which command it was is sent, never the copied text.
 */
import {
  WEB_BEACON_MAX_PATH_LENGTH,
  WEB_BEACON_MAX_UTM_LENGTH,
  WEB_BEACON_PATH,
  WEB_PRODUCTION_HOSTNAME,
  WEB_UTM_PARAMETERS,
  type WebBeacon,
  type WebDownloadTarget,
  type WebUtmParameter,
} from '../../../functions/_lib/web-beacon-contract'
import { APP_DOWNLOAD_PATH } from './app-download'
import { CODE_COPY_CLASS, codeBlockText } from './docs-code-copy'
import { INSTALL_SCRIPT_URL, RAW_INSTALL_SCRIPT_URL } from './install-command'

/** Local development hosts, where `wrangler pages dev` serves the endpoint too. */
const LOCAL_HOSTNAMES: ReadonlySet<string> = new Set(['localhost', '127.0.0.1'])
const GITHUB_HOST = 'github.com'
const RAW_GITHUB_HOST = 'raw.githubusercontent.com'
const RELEASE_ASSET_PATH = /^\/OpenWaggle\/OpenWaggle\/releases\/(?:latest\/)?download\//iu
const RELEASES_PATH = /^\/OpenWaggle\/OpenWaggle\/releases(?:\/|$)/iu
const INSTALL_SCRIPT_PATH = /^\/OpenWaggle\/OpenWaggle\/(?:.+\/)?scripts\/install\.sh$/iu
const INSTALLATION_PAGE_PATH = /^\/docs\/getting-started\/installation\/?$/u
/** The site's own installer shortcuts, which `_redirects` sends to the raw script. */
const INSTALL_SHORTCUT_PATH = new URL(INSTALL_SCRIPT_URL).pathname
const INSTALL_SHORTCUT_PATHS: ReadonlySet<string> = new Set([
  INSTALL_SHORTCUT_PATH,
  `${INSTALL_SHORTCUT_PATH}/`,
  `${INSTALL_SHORTCUT_PATH}.sh`,
])
/** Addresses of the install script as a copied command names them. */
const INSTALL_SCRIPT_ADDRESSES: ReadonlySet<string> = new Set([
  INSTALL_SCRIPT_URL,
  `${INSTALL_SCRIPT_URL}/`,
  `${INSTALL_SCRIPT_URL}.sh`,
  RAW_INSTALL_SCRIPT_URL,
])
/** The site's Download buttons, which `functions/download.ts` sends to an installer. */
const APP_DOWNLOAD_PATHS: ReadonlySet<string> = new Set([
  APP_DOWNLOAD_PATH,
  `${APP_DOWNLOAD_PATH}/`,
])
const HOMEBREW_CASK = 'openwaggle/tap/openwaggle'
const WHITESPACE = /\s+/u
const CONTROL_CHARACTERS = /\p{Cc}/gu
const MIDDLE_BUTTON = 1

/** The browser's tracking-preference signals; any one of them turns the beacons off. */
export interface PrivacySignals {
  readonly doNotTrack?: unknown
  readonly windowDoNotTrack?: unknown
  readonly globalPrivacyControl?: unknown
  readonly webdriver?: unknown
}

/**
 * Whether this page may report: only on openwaggle.ai or a local development host, and never
 * with Do Not Track, Global Privacy Control or browser automation.
 */
export function usageBeaconAllowed(hostname: string, signals: PrivacySignals) {
  if (hostname !== WEB_PRODUCTION_HOSTNAME && !LOCAL_HOSTNAMES.has(hostname)) return false
  if (signals.doNotTrack === '1' || signals.windowDoNotTrack === '1') return false
  const result: boolean = signals.globalPrivacyControl !== true && signals.webdriver !== true
  return result
}

function parsedUrl(href: string, base?: string) {
  try {
    const result: URL | undefined = new URL(href, base)
    return result
  } catch {
    return undefined
  }
}

function isGitHub(url: URL) {
  return url.hostname === GITHUB_HOST
}

/** What a link downloads, or `undefined` when it is not a download, release or install link. */
export function downloadTarget(href: string, pageUrl: string) {
  const url = parsedUrl(href, pageUrl)
  if (url === undefined) return undefined
  if (isGitHub(url) && RELEASE_ASSET_PATH.test(url.pathname)) {
    const target: WebDownloadTarget | undefined = 'release_asset'
    return target
  }
  if (isGitHub(url) && RELEASES_PATH.test(url.pathname)) {
    const target: WebDownloadTarget | undefined = 'github_releases'
    return target
  }
  const scriptHost = isGitHub(url) || url.hostname === RAW_GITHUB_HOST
  if (scriptHost && INSTALL_SCRIPT_PATH.test(url.pathname)) {
    const target: WebDownloadTarget | undefined = 'install_script'
    return target
  }
  return url.origin === parsedUrl(pageUrl)?.origin ? sameSiteTarget(url.pathname) : undefined
}

/** What a link on openwaggle.ai itself downloads: a Download button, the script or the guide. */
function sameSiteTarget(path: string) {
  if (APP_DOWNLOAD_PATHS.has(path)) {
    const target: WebDownloadTarget | undefined = 'release_asset'
    return target
  }
  if (INSTALL_SHORTCUT_PATHS.has(path)) {
    const target: WebDownloadTarget | undefined = 'install_script'
    return target
  }
  const target: WebDownloadTarget | undefined = INSTALLATION_PAGE_PATH.test(path)
    ? 'installation_page'
    : undefined
  return target
}

/**
 * Which install command a copied code block holds: the install script fetched with `curl`, or
 * the Homebrew cask. Any other block, including one that only mentions the script, is not a
 * download.
 */
export function copiedCommandTarget(code: string) {
  const words = code.trim().split(WHITESPACE)
  if (words[0] === 'curl' && words.some((word) => INSTALL_SCRIPT_ADDRESSES.has(word))) {
    const target: WebDownloadTarget | undefined = 'install_command'
    return target
  }
  const homebrew = words[0] === 'brew' && words[1] === 'install' && words.includes(HOMEBREW_CASK)
  const target: WebDownloadTarget | undefined = homebrew ? 'homebrew_command' : undefined
  return target
}

/** The origin of the referring page; its path and query never leave the browser. */
export function referrerOrigin(referrer: string) {
  const url = parsedUrl(referrer)
  const result: string =
    url !== undefined && (url.protocol === 'https:' || url.protocol === 'http:') ? url.origin : ''
  return result
}

/** UTM tags from a query string, without control characters and within the length limit. */
export function campaignTags(search: string) {
  const parameters = new URLSearchParams(search)
  const tags: Partial<Record<WebUtmParameter, string>> = {}
  for (const parameter of WEB_UTM_PARAMETERS) {
    const value = parameters.get(parameter)?.replace(CONTROL_CHARACTERS, '').trim()
    if (value) tags[parameter] = value.slice(0, WEB_BEACON_MAX_UTM_LENGTH)
  }
  return tags
}

export interface PageContext {
  readonly href: string
  readonly referrer: string
}

function pageFields(page: PageContext) {
  const url = new URL(page.href)
  return {
    path: url.pathname.slice(0, WEB_BEACON_MAX_PATH_LENGTH),
    referrer: referrerOrigin(page.referrer),
    ...campaignTags(url.search),
  }
}

export function pageviewBeacon(page: PageContext) {
  const beacon: WebBeacon = { type: 'pageview', ...pageFields(page) }
  return beacon
}

export function downloadClickBeacon(page: PageContext, target: WebDownloadTarget) {
  const beacon: WebBeacon = { type: 'download_click', target, ...pageFields(page) }
  return beacon
}

export interface BeaconTransport {
  readonly sendBeacon?: (url: string, body: string) => boolean
  readonly fetch?: (url: string, init: RequestInit) => Promise<unknown>
}

/**
 * Sends a beacon with `navigator.sendBeacon`, which survives the page unloading, and falls back
 * to a keep-alive `fetch`. Text/plain keeps the request simple. `sendBeacon` always sends with
 * credentials mode `include`, so it would carry cookies for openwaggle.ai if the site set any;
 * it sets none. The `fetch` fallback omits credentials.
 */
export function sendUsageBeacon(beacon: WebBeacon, transport: BeaconTransport) {
  const body = JSON.stringify(beacon)
  if (transport.sendBeacon?.(WEB_BEACON_PATH, body) === true) return
  void transport
    .fetch?.(WEB_BEACON_PATH, {
      method: 'POST',
      body,
      keepalive: true,
      credentials: 'omit',
      headers: { 'Content-Type': 'text/plain;charset=UTF-8' },
    })
    .catch(() => undefined)
}

/** Everything the beacons read from the page, so tests can supply their own. */
export interface BeaconEnvironment {
  readonly hostname: string
  readonly signals: PrivacySignals
  readonly page: () => PageContext
  readonly transport: BeaconTransport
  /** Calls `listener` with the address of every link the visitor follows. */
  readonly onLinkFollowed: (listener: (href: string) => void) => void
  /** Calls `listener` with the code of every block the visitor copies with its Copy button. */
  readonly onCodeCopied: (listener: (code: string) => void) => void
}

/**
 * Reports this page view, every download link followed and every install command copied.
 * Returns whether it reports.
 */
export function startUsageBeacon(environment: BeaconEnvironment) {
  if (!usageBeaconAllowed(environment.hostname, environment.signals)) return false
  sendUsageBeacon(pageviewBeacon(environment.page()), environment.transport)
  const report = (target: WebDownloadTarget | undefined) => {
    if (target === undefined) return
    sendUsageBeacon(downloadClickBeacon(environment.page(), target), environment.transport)
  }
  environment.onLinkFollowed((href) => report(downloadTarget(href, environment.page().href)))
  environment.onCodeCopied((code) => report(copiedCommandTarget(code)))
  return true
}

function followedLink(event: MouseEvent) {
  if (event.type === 'auxclick' && event.button !== MIDDLE_BUTTON) return undefined
  const anchor = event.target instanceof Element ? event.target.closest('a[href]') : null
  return anchor instanceof HTMLAnchorElement ? anchor.href : undefined
}

/** The code of the block whose Copy button (docs-code-copy.ts) was clicked. */
function copiedCode(event: MouseEvent) {
  const button =
    event.target instanceof Element ? event.target.closest(`.${CODE_COPY_CLASS}`) : null
  const pre = button?.parentElement?.querySelector('pre')
  return pre instanceof HTMLPreElement ? codeBlockText(pre) : undefined
}

/** The live page: `window.location`, `document.referrer` and the browser's beacon APIs. */
export function browserBeaconEnvironment() {
  // Neither signal is in the DOM types: `window.doNotTrack` is legacy, Global Privacy Control new.
  const browserWindow: object = window
  const browserNavigator: object = navigator
  const environment: BeaconEnvironment = {
    hostname: window.location.hostname,
    signals: {
      doNotTrack: navigator.doNotTrack,
      windowDoNotTrack: 'doNotTrack' in browserWindow ? browserWindow.doNotTrack : undefined,
      globalPrivacyControl:
        'globalPrivacyControl' in browserNavigator
          ? browserNavigator.globalPrivacyControl
          : undefined,
      webdriver: navigator.webdriver,
    },
    page: () => ({ href: window.location.href, referrer: document.referrer }),
    transport: {
      sendBeacon: (url, body) => navigator.sendBeacon(url, body),
      fetch: (url, init) => fetch(url, init),
    },
    onLinkFollowed: (listener) => {
      const handle = (event: MouseEvent) => {
        const href = followedLink(event)
        if (href !== undefined) listener(href)
      }
      document.addEventListener('click', handle, { capture: true })
      document.addEventListener('auxclick', handle, { capture: true })
    },
    onCodeCopied: (listener) => {
      document.addEventListener(
        'click',
        (event) => {
          const code = copiedCode(event)
          if (code !== undefined) listener(code)
        },
        { capture: true },
      )
    },
  }
  return environment
}
