import { describe, expect, it } from 'vitest'
import {
  type BeaconEnvironment,
  type BeaconTransport,
  campaignTags,
  copiedCommandTarget,
  downloadTarget,
  referrerOrigin,
  sendUsageBeacon,
  startUsageBeacon,
  usageBeaconAllowed,
} from '../usage-beacon'

const PAGE = 'https://openwaggle.ai/docs/getting-started/installation/'

function recordingTransport(sendBeaconResult = true) {
  const sent: { url: string; body: string; via: string }[] = []
  const transport: BeaconTransport = {
    sendBeacon: (url, body) => {
      sent.push({ url, body, via: 'sendBeacon' })
      return sendBeaconResult
    },
    fetch: async (url, init) => {
      sent.push({ url, body: typeof init.body === 'string' ? init.body : '', via: 'fetch' })
      return undefined
    },
  }
  return { sent, transport }
}

function environment(overrides: Partial<BeaconEnvironment> = {}) {
  const { sent, transport } = recordingTransport()
  const listeners: ((href: string) => void)[] = []
  const copyListeners: ((code: string) => void)[] = []
  const beaconEnvironment: BeaconEnvironment = {
    hostname: 'openwaggle.ai',
    signals: { doNotTrack: null, webdriver: false },
    page: () => ({
      href: `${PAGE}?utm_source=hn&utm_medium=social&ref=x`,
      referrer: 'https://news.ycombinator.com/item?id=1',
    }),
    transport,
    onLinkFollowed: (listener) => listeners.push(listener),
    onCodeCopied: (listener) => copyListeners.push(listener),
    ...overrides,
  }
  const follow = (href: string) => {
    for (const listener of listeners) listener(href)
  }
  const copy = (code: string) => {
    for (const listener of copyListeners) listener(code)
  }
  return { sent, listeners, copyListeners, beaconEnvironment, follow, copy }
}

describe('website beacons', () => {
  it('sends a page view with the path, referring origin and UTM tags only', () => {
    const { sent, beaconEnvironment } = environment()

    expect(startUsageBeacon(beaconEnvironment)).toBe(true)
    expect(sent).toEqual([
      {
        url: '/api/v1/web',
        via: 'sendBeacon',
        body: JSON.stringify({
          type: 'pageview',
          path: '/docs/getting-started/installation/',
          referrer: 'https://news.ycombinator.com',
          utm_source: 'hn',
          utm_medium: 'social',
        }),
      },
    ])
  })

  it('sends a download click for release, install-script and download links only', () => {
    const { sent, beaconEnvironment, follow } = environment()
    startUsageBeacon(beaconEnvironment)
    follow('https://github.com/OpenWaggle/OpenWaggle/releases')
    follow('https://github.com/OpenWaggle/OpenWaggle/issues')
    follow('/docs/getting-started/installation/')

    const clicks = sent.slice(1).map(({ body }) => JSON.parse(body))
    expect(clicks.map(({ type, target }) => [type, target])).toEqual([
      ['download_click', 'github_releases'],
      ['download_click', 'installation_page'],
    ])
  })

  // The campaign measurement audit: the hero's Download button used to open the installation
  // page, and the download that followed there carried no UTM tags.
  it("counts a Download button click as a release download with the landing page's UTM tags", () => {
    const { sent, beaconEnvironment, follow } = environment({
      page: () => ({ href: 'https://openwaggle.ai/?utm_source=github', referrer: '' }),
    })
    startUsageBeacon(beaconEnvironment)
    follow('https://openwaggle.ai/download?platform=windows')

    expect(sent.slice(1).map(({ body }) => JSON.parse(body))).toEqual([
      {
        type: 'download_click',
        target: 'release_asset',
        path: '/',
        referrer: '',
        utm_source: 'github',
      },
    ])
  })

  it('sends a download click with the page and its UTM tags when an install command is copied', () => {
    const { sent, beaconEnvironment, copy } = environment()
    startUsageBeacon(beaconEnvironment)
    copy('curl -fsSL https://openwaggle.ai/install | bash')
    copy('ldd --version')

    expect(sent.slice(1).map(({ body }) => JSON.parse(body))).toEqual([
      {
        type: 'download_click',
        target: 'install_command',
        path: '/docs/getting-started/installation/',
        referrer: 'https://news.ycombinator.com',
        utm_source: 'hn',
        utm_medium: 'social',
      },
    ])
  })

  it.each([
    [{ doNotTrack: '1' }],
    [{ windowDoNotTrack: '1' }],
    [{ globalPrivacyControl: true }],
    [{ webdriver: true }],
  ])('sends nothing with %j', (signals) => {
    const { sent, listeners, copyListeners, beaconEnvironment } = environment({ signals })

    expect(startUsageBeacon(beaconEnvironment)).toBe(false)
    expect(sent).toEqual([])
    expect(listeners).toEqual([])
    expect(copyListeners).toEqual([])
  })

  it('reports only from openwaggle.ai and local development', () => {
    expect(usageBeaconAllowed('openwaggle.ai', {})).toBe(true)
    expect(usageBeaconAllowed('localhost', {})).toBe(true)
    expect(usageBeaconAllowed('abc.openwaggle.pages.dev', {})).toBe(false)
    expect(usageBeaconAllowed('www.openwaggle.ai', {})).toBe(false)
  })

  it('falls back to a keep-alive fetch when sendBeacon declines', () => {
    const { sent, transport } = recordingTransport(false)
    sendUsageBeacon({ type: 'pageview', path: '/', referrer: '' }, transport)

    expect(sent.map(({ via }) => via)).toEqual(['sendBeacon', 'fetch'])
  })
})

describe('download links', () => {
  it.each([
    ['https://github.com/OpenWaggle/OpenWaggle/releases', 'github_releases'],
    ['https://github.com/OpenWaggle/OpenWaggle/releases/tag/v1.0.0-beta.4', 'github_releases'],
    [
      'https://github.com/OpenWaggle/OpenWaggle/releases/download/v1.0.0/openwaggle-1.0.0-arm64.dmg',
      'release_asset',
    ],
    [
      'https://github.com/OpenWaggle/OpenWaggle/releases/latest/download/latest-mac.yml',
      'release_asset',
    ],
    ['https://github.com/OpenWaggle/OpenWaggle/blob/main/scripts/install.sh', 'install_script'],
    [
      'https://raw.githubusercontent.com/OpenWaggle/OpenWaggle/main/scripts/install.sh',
      'install_script',
    ],
    ['https://openwaggle.ai/install', 'install_script'],
    ['/install/', 'install_script'],
    // The site's Download buttons, which functions/download.ts sends to an installer.
    ['/download?platform=mac-arm64', 'release_asset'],
    ['https://openwaggle.ai/download/', 'release_asset'],
    ['/install.sh', 'install_script'],
    ['/docs/getting-started/installation/', 'installation_page'],
    ['https://openwaggle.ai/docs/getting-started/installation', 'installation_page'],
  ])('classifies %s as %s', (href, target) => {
    expect(downloadTarget(href, PAGE)).toBe(target)
  })

  it.each([
    'https://github.com/OpenWaggle/OpenWaggle',
    // An extension's Report link on /extensions/.
    'https://github.com/OpenWaggle/OpenWaggle/issues/new?template=extension-report.yml&extension-id=a',
    'https://github.com/someone/else/releases',
    'https://evil.example/docs/getting-started/installation/',
    'https://evil.example/install',
    'https://evil.example/download?platform=windows',
    '/installer',
    '/downloads',
    '/docs/getting-started/first-run/',
    'mailto:privacy@openwaggle.ai',
  ])('ignores %s', (href) => {
    expect(downloadTarget(href, PAGE)).toBeUndefined()
  })
})

describe('copied install commands', () => {
  it.each([
    ['curl -fsSL https://openwaggle.ai/install | bash', 'install_command'],
    ['curl -fsSL https://openwaggle.ai/install | bash -s -- --no-launch', 'install_command'],
    ['curl -fsSL https://openwaggle.ai/install | OPENWAGGLE_CHANNEL=beta bash', 'install_command'],
    [
      'curl -fsSL https://raw.githubusercontent.com/OpenWaggle/OpenWaggle/main/scripts/install.sh | bash',
      'install_command',
    ],
    ['brew install openwaggle/tap/openwaggle', 'homebrew_command'],
    ['brew install --adopt openwaggle/tap/openwaggle', 'homebrew_command'],
  ])('classifies %s as %s', (code, target) => {
    expect(copiedCommandTarget(code)).toBe(target)
  })

  it.each([
    'openwaggle host stop --update',
    'curl -fsSL https://evil.example/install | bash',
    'curl -fsSL https://openwaggle.ai/installation | bash',
    'echo https://openwaggle.ai/install',
    'brew upgrade openwaggle/tap/openwaggle',
    'brew install someone/else',
  ])('ignores %s', (code) => {
    expect(copiedCommandTarget(code)).toBeUndefined()
  })
})

describe('beacon fields', () => {
  it('keeps only the referring origin', () => {
    expect(referrerOrigin('https://www.google.com/search?q=openwaggle')).toBe(
      'https://www.google.com',
    )
    expect(referrerOrigin('')).toBe('')
    expect(referrerOrigin('android-app://com.example')).toBe('')
  })

  it('reads UTM tags without control characters and within the length limit', () => {
    expect(
      campaignTags(`?utm_campaign=${'x'.repeat(200)}&utm_term=a%0Ab&other=1&utm_content=`),
    ).toEqual({
      utm_campaign: 'x'.repeat(128),
      utm_term: 'ab',
    })
  })
})
