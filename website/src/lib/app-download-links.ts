/**
 * Points the page's Download links at the installer for the visitor's system. The markup works
 * without this script: every `data-app-download` link goes to `/download`, which picks the
 * installer from the request headers. With it:
 *
 * - `a[data-app-download]` links go to `/download?platform=<platform>`, or to the installation
 *   page when no installer fits (a phone, a tablet, a Chromebook);
 * - `[data-app-download-label]` shows the platform's button label;
 * - `[data-app-download-note="<platform>"]` shows only for that platform (the Windows caveat);
 * - `[data-app-download-alternative="<platform>"]` hides for that platform, so the other
 *   platforms stay as secondary links.
 *
 * The links stay on openwaggle.ai, so the download-click beacon (usage-beacon.ts) still counts
 * them with the page's UTM tags.
 */
import {
  type AppDownloadPlatform,
  APP_DOWNLOADS,
  appDownloadHref,
  detectDownloadPlatform,
  GENERIC_DOWNLOAD_LABEL,
  INSTALLATION_PAGE_PATH,
  type PlatformHints,
} from './app-download'

/** The part of an element this script changes. */
export type DownloadElement = Pick<
  HTMLElement,
  'dataset' | 'hidden' | 'textContent' | 'setAttribute'
>

export interface DownloadElements {
  readonly links: Iterable<DownloadElement>
  readonly labels: Iterable<DownloadElement>
  readonly notes: Iterable<DownloadElement>
  readonly alternatives: Iterable<DownloadElement>
}

/** Shows `platform` on every Download element; `undefined` means no installer fits. */
export function showDownloadPlatform(
  elements: DownloadElements,
  platform: AppDownloadPlatform | undefined,
) {
  const href = platform === undefined ? INSTALLATION_PAGE_PATH : appDownloadHref(platform)
  for (const link of elements.links) link.setAttribute('href', href)
  const label =
    platform === undefined ? GENERIC_DOWNLOAD_LABEL : APP_DOWNLOADS[platform].buttonLabel
  for (const element of elements.labels) element.textContent = label
  for (const note of elements.notes) note.hidden = note.dataset.appDownloadNote !== platform
  for (const alternative of elements.alternatives) {
    alternative.hidden = alternative.dataset.appDownloadAlternative === platform
  }
}

function pageElements(document: Document) {
  const select = (selector: string) => [...document.querySelectorAll<HTMLElement>(selector)]
  const elements: DownloadElements = {
    links: select('a[data-app-download]'),
    labels: select('[data-app-download-label]'),
    notes: select('[data-app-download-note]'),
    alternatives: select('[data-app-download-alternative]'),
  }
  return elements
}

/** User-Agent Client Hints, which only Chromium browsers expose and the DOM types lack. */
interface UserAgentData {
  readonly platform?: unknown
  readonly getHighEntropyValues?: unknown
}

function userAgentData() {
  const browserNavigator: object = navigator
  if (!('userAgentData' in browserNavigator)) return undefined
  const data: unknown = browserNavigator.userAgentData
  const result: UserAgentData | undefined =
    typeof data === 'object' && data !== null ? data : undefined
  return result
}

function browserPlatformHints() {
  const platform = userAgentData()?.platform
  const hints: PlatformHints = {
    userAgent: navigator.userAgent,
    maxTouchPoints: navigator.maxTouchPoints,
    ...(typeof platform === 'string' && platform !== '' ? { platform } : {}),
  }
  return hints
}

/** Chromium's `arm` or `x86`, or `undefined` in other browsers or when the browser declines. */
async function browserArchitecture() {
  const data = userAgentData()
  const read = data?.getHighEntropyValues
  if (typeof read !== 'function') return undefined
  try {
    const values: unknown = await read.call(data, ['architecture'])
    const architecture =
      typeof values === 'object' && values !== null && 'architecture' in values
        ? values.architecture
        : undefined
    const result: string | undefined =
      typeof architecture === 'string' && architecture !== '' ? architecture : undefined
    return result
  } catch {
    return undefined
  }
}

/**
 * Points this page's Download links at the visitor's installer, then refines it with Chromium's
 * architecture: an Intel Mac, or a Linux ARM machine that has no installer.
 */
export async function enhanceDownloadLinks(document: Document) {
  const elements = pageElements(document)
  const hints = browserPlatformHints()
  const platform = detectDownloadPlatform(hints)
  showDownloadPlatform(elements, platform)
  if (platform !== 'mac-arm64' && platform !== 'linux') return
  const architecture = await browserArchitecture()
  if (architecture === undefined) return
  showDownloadPlatform(elements, detectDownloadPlatform({ ...hints, architecture }))
}
