/**
 * The website's Download buttons. Each one links to `https://openwaggle.ai/download?platform=…`,
 * which the Pages Function `functions/download.ts` answers with a redirect to that platform's
 * installer in the newest app release (`functions/_lib/app-download.ts`). The page picks the
 * platform from the browser (`app-download-links.ts`); without a script, `/download` alone picks
 * it from the request headers. The Function and the page both read this file.
 *
 * Installer names follow `artifactName` in electron-builder.ts, `${name}-${version}-${arch}.${ext}`,
 * with electron-builder's own arch name for the AppImage; `app-download.unit.test.ts` checks them
 * against that config and against the release asset classifier.
 */

export const APP_DOWNLOAD_PATH = '/download'
export const APP_DOWNLOAD_PLATFORM_PARAMETER = 'platform'
/** Where a visitor goes when no installer fits: a phone, a tablet, or no release found. */
export const INSTALLATION_PAGE_PATH = '/docs/getting-started/installation/'
/** The installation page's section on SmartScreen warnings and checking a Windows installer's SHA-256. */
export const WINDOWS_FIRST_RUN_PATH = `${INSTALLATION_PAGE_PATH}#open-the-app-for-the-first-time`
export const RELEASE_DOWNLOAD_BASE_URL =
  'https://github.com/OpenWaggle/OpenWaggle/releases/download'
/** The package name electron-builder puts first in every installer's file name. */
const INSTALLER_NAME_PREFIX = 'openwaggle'
/** The label of a Download button before, or without, a platform. */
export const GENERIC_DOWNLOAD_LABEL = 'Download OpenWaggle'

export const APP_DOWNLOAD_PLATFORMS = ['mac-arm64', 'mac-x64', 'windows', 'linux'] as const
export type AppDownloadPlatform = (typeof APP_DOWNLOAD_PLATFORMS)[number]

interface AppDownload {
  /** The platform as a link to its installer names it. */
  readonly name: string
  /** The primary button's label once the page knows the platform. */
  readonly buttonLabel: string
  /** The installer's file name after `openwaggle-<version>-`. */
  readonly assetSuffix: string
  /** Said next to the platform wherever it is offered. */
  readonly caveat?: string
}

export const APP_DOWNLOADS: Readonly<Record<AppDownloadPlatform, AppDownload>> = {
  'mac-arm64': {
    name: 'macOS (Apple silicon)',
    buttonLabel: 'Download for macOS',
    assetSuffix: 'arm64.dmg',
  },
  'mac-x64': {
    name: 'macOS (Intel)',
    buttonLabel: 'Download for macOS (Intel)',
    assetSuffix: 'x64.dmg',
  },
  windows: {
    name: 'Windows',
    buttonLabel: 'Download for Windows',
    assetSuffix: 'x64.exe',
    caveat: 'experimental (unsigned)',
  },
  linux: {
    name: 'Linux (AppImage)',
    buttonLabel: 'Download for Linux',
    assetSuffix: 'x86_64.AppImage',
  },
}

const PLATFORM_NAMES: ReadonlySet<string> = new Set(APP_DOWNLOAD_PLATFORMS)

function isAppDownloadPlatform(value: string): value is AppDownloadPlatform {
  return PLATFORM_NAMES.has(value)
}

/** The `?platform=` value as a platform, or `undefined` when it is missing or unknown. */
export function parseDownloadPlatform(value: string | null) {
  const platform: AppDownloadPlatform | undefined =
    value !== null && isAppDownloadPlatform(value) ? value : undefined
  return platform
}

/** The site address a Download link for `platform` points at. */
export function appDownloadHref(platform: AppDownloadPlatform) {
  return `${APP_DOWNLOAD_PATH}?${APP_DOWNLOAD_PLATFORM_PARAMETER}=${platform}`
}

/** The installer's file name in the release tagged `tag`, such as `v1.0.0-beta.54`. */
export function installerFileName(tag: string, platform: AppDownloadPlatform) {
  const version = tag.replace(/^v/u, '')
  return `${INSTALLER_NAME_PREFIX}-${version}-${APP_DOWNLOADS[platform].assetSuffix}`
}

/** The installer's download address on GitHub Releases. */
export function installerUrl(tag: string, platform: AppDownloadPlatform) {
  const file = installerFileName(tag, platform)
  return `${RELEASE_DOWNLOAD_BASE_URL}/${encodeURIComponent(tag)}/${encodeURIComponent(file)}`
}

/**
 * What a browser says about its system. In the page: `navigator.userAgent`,
 * `navigator.userAgentData.platform` and its `architecture` high-entropy value, and
 * `navigator.maxTouchPoints`. In the Function: the `User-Agent`, `Sec-CH-UA-Platform` and
 * `Sec-CH-UA-Arch` headers.
 */
export interface PlatformHints {
  readonly userAgent: string
  /** A User-Agent Client Hints platform: `macOS`, `Windows`, `Linux`, `Android`, `Chrome OS`… */
  readonly platform?: string
  /** A User-Agent Client Hints architecture: `arm` or `x86`. */
  readonly architecture?: string
  readonly maxTouchPoints?: number
}

const NO_DESKTOP_INSTALLER = /Android|iPhone|iPad|iPod|CrOS|Mobile/iu
const NO_DESKTOP_INSTALLER_PLATFORMS: ReadonlySet<string> = new Set([
  'android',
  'ios',
  'chrome os',
  'chromium os',
])
const MAC_USER_AGENT = /Macintosh|Mac OS X/u
const WINDOWS_USER_AGENT = /Windows/u
const LINUX_USER_AGENT = /Linux|X11/u
/** An iPad asking for the desktop site says Macintosh; a Mac has no touch screen. */
const MAX_MAC_TOUCH_POINTS = 1
const INTEL_ARCHITECTURE = 'x86'
const ARM_ARCHITECTURE = 'arm'
const ARM_LINUX_USER_AGENT = /aarch64|arm64|armv\d/iu

function macPlatform(hints: PlatformHints) {
  if ((hints.maxTouchPoints ?? 0) > MAX_MAC_TOUCH_POINTS) return undefined
  // Safari and Firefox never say which Mac they run on, and the Apple silicon build is the one
  // most Macs need, so only Chromium's architecture hint picks Intel. The Intel link stays one
  // click away next to the button.
  const platform: AppDownloadPlatform | undefined =
    hints.architecture?.toLowerCase() === INTEL_ARCHITECTURE ? 'mac-x64' : 'mac-arm64'
  return platform
}

/** Only an x64 AppImage is built, so a Linux ARM machine has none. */
function linuxPlatform(hints: PlatformHints) {
  const arm =
    hints.architecture?.toLowerCase() === ARM_ARCHITECTURE ||
    ARM_LINUX_USER_AGENT.test(hints.userAgent)
  const platform: AppDownloadPlatform | undefined = arm ? undefined : 'linux'
  return platform
}

/**
 * Whether the hints name this system: the Client Hints platform when there is one, else the
 * User-Agent, which browsers freeze and trim.
 */
function namesSystem(hints: PlatformHints, clientHint: string, userAgent: RegExp) {
  const name = hints.platform?.toLowerCase() ?? ''
  return name === '' ? userAgent.test(hints.userAgent) : name === clientHint
}

/**
 * The installer that fits this browser's system, or `undefined` for a phone, a tablet, a
 * Chromebook, a Linux ARM machine or a system the hints do not name.
 */
export function detectDownloadPlatform(hints: PlatformHints) {
  const name = hints.platform?.toLowerCase() ?? ''
  if (NO_DESKTOP_INSTALLER_PLATFORMS.has(name)) return undefined
  if (name === '' && NO_DESKTOP_INSTALLER.test(hints.userAgent)) return undefined
  if (namesSystem(hints, 'macos', MAC_USER_AGENT)) return macPlatform(hints)
  if (namesSystem(hints, 'windows', WINDOWS_USER_AGENT)) {
    return 'windows' satisfies AppDownloadPlatform
  }
  const platform: AppDownloadPlatform | undefined = namesSystem(hints, 'linux', LINUX_USER_AGENT)
    ? linuxPlatform(hints)
    : undefined
  return platform
}
