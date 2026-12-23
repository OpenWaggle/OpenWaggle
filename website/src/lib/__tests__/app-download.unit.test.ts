import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { classifyReleaseAsset } from '../../../../functions/_lib/release-assets'
import {
  APP_DOWNLOAD_PLATFORMS,
  type AppDownloadPlatform,
  detectDownloadPlatform,
  installerFileName,
  installerUrl,
  type PlatformHints,
} from '../app-download'
import { type DownloadElement, showDownloadPlatform } from '../app-download-links'

const REPOSITORY_ROOT = new URL('../../../../', import.meta.url)

const MAC_SAFARI =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Safari/605.1.15'
const WINDOWS_CHROME =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'
const LINUX_FIREFOX = 'Mozilla/5.0 (X11; Linux x86_64; rv:133.0) Gecko/20100101 Firefox/133.0'
const ANDROID_CHROME =
  'Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36'
const IPHONE_SAFARI =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1'
const CHROMEBOOK =
  'Mozilla/5.0 (X11; CrOS x86_64 14541.0.0) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'

/** The installers of v1.0.0-beta.54 as GitHub lists them. */
const BETA_54_ASSETS = [
  'openwaggle-1.0.0-beta.54-arm64.dmg',
  'openwaggle-1.0.0-beta.54-arm64.zip',
  'openwaggle-1.0.0-beta.54-x64.dmg',
  'openwaggle-1.0.0-beta.54-x64.exe',
  'openwaggle-1.0.0-beta.54-x64.zip',
  'openwaggle-1.0.0-beta.54-x86_64.AppImage',
  'SHA256SUMS.txt',
]

describe('the installer for a browser', () => {
  it.each<[string, PlatformHints, AppDownloadPlatform | undefined]>([
    // Safari and Firefox say "Intel Mac OS X" on every Mac, so a Mac gets Apple silicon.
    ['Safari on a Mac', { userAgent: MAC_SAFARI }, 'mac-arm64'],
    [
      'Chrome on an Apple silicon Mac',
      { userAgent: MAC_SAFARI, platform: 'macOS', architecture: 'arm' },
      'mac-arm64',
    ],
    [
      'Chrome on an Intel Mac',
      { userAgent: MAC_SAFARI, platform: 'macOS', architecture: 'x86' },
      'mac-x64',
    ],
    [
      'an iPad asking for the desktop site',
      { userAgent: MAC_SAFARI, maxTouchPoints: 5 },
      undefined,
    ],
    ['Chrome on Windows', { userAgent: WINDOWS_CHROME, platform: 'Windows' }, 'windows'],
    ['Windows by User-Agent alone', { userAgent: WINDOWS_CHROME }, 'windows'],
    ['Firefox on Linux', { userAgent: LINUX_FIREFOX }, 'linux'],
    // Only an x64 AppImage is built.
    [
      'Firefox on Linux ARM',
      { userAgent: 'Mozilla/5.0 (X11; Linux aarch64; rv:133.0) Gecko/20100101 Firefox/133.0' },
      undefined,
    ],
    [
      'Chrome on Linux ARM',
      { userAgent: LINUX_FIREFOX, platform: 'Linux', architecture: 'arm' },
      undefined,
    ],
    ['Chrome on Android', { userAgent: ANDROID_CHROME, platform: 'Android' }, undefined],
    ['Android by User-Agent alone', { userAgent: ANDROID_CHROME }, undefined],
    ['an iPhone', { userAgent: IPHONE_SAFARI }, undefined],
    ['a Chromebook', { userAgent: CHROMEBOOK, platform: 'Chrome OS' }, undefined],
    [
      'a Client Hints platform that disagrees with a frozen User-Agent',
      { userAgent: WINDOWS_CHROME, platform: 'Linux' },
      'linux',
    ],
    ['an unknown client', { userAgent: 'curl/8.7.1' }, undefined],
  ])('%s', (_name, hints, platform) => {
    expect(detectDownloadPlatform(hints)).toBe(platform)
  })
})

describe('installer names', () => {
  // install.sh and the release workflow rely on the same names (electron-builder.ts).
  it('follow the artifact name electron-builder gives each platform', () => {
    const config = readFileSync(new URL('electron-builder.ts', REPOSITORY_ROOT), 'utf8')
    const appPackage: unknown = JSON.parse(
      readFileSync(new URL('package.json', REPOSITORY_ROOT), 'utf8'),
    )
    expect(appPackage).toMatchObject({ name: 'openwaggle' })
    expect(
      config.match(/artifactName: '\$\{name\}-\$\{version\}-\$\{arch\}\.\$\{ext\}'/gu),
    ).toHaveLength(3)
  })

  it('name a file each release has, for the platform and chip the link promises', () => {
    const expected: Readonly<Record<AppDownloadPlatform, readonly [string, string]>> = {
      'mac-arm64': ['darwin', 'arm64'],
      'mac-x64': ['darwin', 'x64'],
      windows: ['win32', 'x64'],
      linux: ['linux', 'x64'],
    }
    for (const platform of APP_DOWNLOAD_PLATFORMS) {
      const name = installerFileName('v1.0.0-beta.54', platform)
      expect(BETA_54_ASSETS, platform).toContain(name)
      const asset = classifyReleaseAsset(name)
      expect([asset?.platform, asset?.arch], platform).toEqual(expected[platform])
      expect(asset?.kind, platform).not.toBe('mac_zip')
    }
  })

  it('keep crawlers off the redirect to an installer', () => {
    const robots = readFileSync(new URL('website/public/robots.txt', REPOSITORY_ROOT), 'utf8')
    expect(robots.split(/\r?\n/u)).toContain('Disallow: /download')
  })

  it('download from the release with the tag in its path', () => {
    expect(installerUrl('v1.0.0', 'linux')).toBe(
      'https://github.com/OpenWaggle/OpenWaggle/releases/download/v1.0.0/openwaggle-1.0.0-x86_64.AppImage',
    )
  })
})

function element(dataset: DOMStringMap = {}) {
  const attributes = new Map<string, string>()
  const result = {
    dataset,
    hidden: false,
    textContent: '',
    attributes,
    setAttribute: (name: string, value: string) => {
      attributes.set(name, value)
    },
  } satisfies DownloadElement & { readonly attributes: Map<string, string> }
  return result
}

describe("the page's Download elements", () => {
  function page() {
    const link = element({ appDownload: '' })
    const label = element()
    const note = element({ appDownloadNote: 'windows' })
    const alternatives = APP_DOWNLOAD_PLATFORMS.map((platform) =>
      element({ appDownloadAlternative: platform }),
    )
    const elements = { links: [link], labels: [label], notes: [note], alternatives }
    const hiddenAlternatives = () =>
      alternatives
        .filter(({ hidden }) => hidden)
        .map(({ dataset }) => dataset.appDownloadAlternative)
    return { link, label, note, elements, hiddenAlternatives }
  }

  it('offer the detected installer first and keep the others as secondary links', () => {
    const { link, label, note, elements, hiddenAlternatives } = page()
    showDownloadPlatform(elements, 'windows')

    expect(link.attributes.get('href')).toBe('/download?platform=windows')
    expect(label.textContent).toBe('Download for Windows')
    expect(note.hidden).toBe(false)
    expect(hiddenAlternatives()).toEqual(['windows'])

    showDownloadPlatform(elements, 'mac-x64')
    expect(link.attributes.get('href')).toBe('/download?platform=mac-x64')
    expect(label.textContent).toBe('Download for macOS (Intel)')
    expect(note.hidden).toBe(true)
    expect(hiddenAlternatives()).toEqual(['mac-x64'])
  })

  it('send a system with no installer to the installation page and list every platform', () => {
    const { link, label, note, elements, hiddenAlternatives } = page()
    showDownloadPlatform(elements, undefined)

    expect(link.attributes.get('href')).toBe('/docs/getting-started/installation/')
    expect(label.textContent).toBe('Download OpenWaggle')
    expect(note.hidden).toBe(true)
    expect(hiddenAlternatives()).toEqual([])
  })
})
