import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  openDesktopApp: vi.fn(async (_link: string | null) => undefined),
}))

vi.mock('../desktop-automation-policy', () => ({ isAutomationMode: () => false }))
vi.mock('../host-shell/desktop-ui', () => ({ openDesktopApp: mocks.openDesktopApp }))

const {
  desktopAppLaunchArguments,
  desktopAppLaunchCommand,
  forwardSessionLinksFromBackgroundProcess,
} = await import('../session-link-forwarding')

beforeEach(() => mocks.openDesktopApp.mockClear())

describe('desktopAppLaunchArguments', () => {
  it('starts a new desktop app instance with the link as a launch argument', () => {
    expect(
      desktopAppLaunchArguments(
        '/Applications/OpenWaggle.app/Contents/MacOS/OpenWaggle',
        'openwaggle://sessions/s-1',
      ),
    ).toEqual([
      '-n',
      '-a',
      '/Applications/OpenWaggle.app',
      '--args',
      '--',
      'openwaggle://sessions/s-1',
    ])
  })
})

describe('desktopAppLaunchCommand', () => {
  const executable = '/Applications/OpenWaggle.app/Contents/MacOS/OpenWaggle'

  const cases: [NodeJS.Platform, string | null, { command: string; args: string[] }][] = [
    [
      'darwin',
      'openwaggle://sessions/s-1',
      {
        command: 'open',
        args: [
          '-n',
          '-a',
          '/Applications/OpenWaggle.app',
          '--args',
          '--',
          'openwaggle://sessions/s-1',
        ],
      },
    ],
    ['darwin', null, { command: 'open', args: ['-n', '-a', '/Applications/OpenWaggle.app'] }],
    [
      'linux',
      'openwaggle://sessions/s-1',
      { command: executable, args: ['openwaggle://sessions/s-1'] },
    ],
    ['win32', null, { command: executable, args: [] }],
  ]

  it.each(cases)('starts the app on %s with link %s', (platform, link, expected) => {
    expect(desktopAppLaunchCommand(executable, link, platform)).toEqual(expected)
  })
})

describe('forwardSessionLinksFromBackgroundProcess', () => {
  it('hands only a delivered Session link to the desktop app', () => {
    let deliver: ((url: string) => void) | undefined
    forwardSessionLinksFromBackgroundProcess(
      {
        isPackaged: true,
        onOpenUrl: (listener) => {
          deliver = (url) => listener({ preventDefault: vi.fn() }, url)
          return () => undefined
        },
      },
      { platform: 'darwin', channel: 'stable' },
    )

    deliver?.('openwaggle://sessions/s-1')
    deliver?.('openwaggle://app/index.html')

    expect(mocks.openDesktopApp).toHaveBeenCalledExactlyOnceWith('openwaggle://sessions/s-1')
  })
})
