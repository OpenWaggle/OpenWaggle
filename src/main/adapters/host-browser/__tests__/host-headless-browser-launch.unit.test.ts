import { Effect } from 'effect'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  HostBrowserRootError,
  hostBrowserLaunchFailure,
  launchHostHeadlessBrowser,
} from '../host-headless-browser-launch'

const launched = vi.hoisted(() => {
  const options: unknown[] = []
  return { options }
})
vi.mock('playwright-core', () => ({
  chromium: {
    launch: (options: unknown) => {
      launched.options.push(options)
      return Promise.resolve({})
    },
  },
}))

afterEach(() => {
  vi.unstubAllEnvs()
  launched.options.length = 0
})

const linuxUser = { platform: 'linux' as const, userId: 1000, sandboxSetting: undefined }
const linuxRoot = { ...linuxUser, userId: 0 }

describe('the Host headless browser launch', () => {
  it('refuses to run sandboxed as root, before it starts anything', async () => {
    const error = await Effect.runPromise(
      Effect.flip(launchHostHeadlessBrowser({ executablePath: '/missing', host: linuxRoot })),
    )
    expect(error).toBeInstanceOf(HostBrowserRootError)
    expect(error.message).toContain('OPENWAGGLE_HOST_BROWSER_SANDBOX=0')
  })

  it("points a blocked sandbox at setup, and root's at the variable", () => {
    const blocked = 'No usable sandbox! Update your kernel or see …'
    expect(hostBrowserLaunchFailure(linuxUser, blocked).message).toContain(
      'openwaggle browser setup',
    )
    expect(hostBrowserLaunchFailure(linuxRoot, blocked)).toBeInstanceOf(HostBrowserRootError)
  })

  it('points missing Linux libraries at setup', () => {
    const message = hostBrowserLaunchFailure(
      linuxUser,
      'chrome-headless-shell: error while loading shared libraries: libnss3.so',
    ).message
    expect(message).toContain('missing libraries or fonts')
    expect(message).toContain('openwaggle browser setup')
  })

  it("keeps another failure's first line", () => {
    expect(
      hostBrowserLaunchFailure(
        { ...linuxUser, platform: 'darwin' },
        '\nTimeout 30000ms exceeded.\n',
      ).message,
    ).toContain('did not start: Timeout 30000ms exceeded.')
  })

  it("gives the browser the proxy and Windows' folders, never the Host's keys", async () => {
    vi.stubEnv('HTTPS_PROXY', 'http://proxy.example:3128')
    vi.stubEnv('NO_PROXY', 'localhost')
    vi.stubEnv('SystemRoot', 'C:\\Windows')
    vi.stubEnv('LOCALAPPDATA', 'C:\\Users\\ada\\AppData\\Local')
    vi.stubEnv('OPENAI_API_KEY', 'sk-secret')

    await Effect.runPromise(
      launchHostHeadlessBrowser({ executablePath: '/shell', host: linuxUser }),
    )

    expect(launched.options).toHaveLength(1)
    expect(launched.options[0]).toMatchObject({
      env: {
        HTTPS_PROXY: 'http://proxy.example:3128',
        NO_PROXY: 'localhost',
        SystemRoot: 'C:\\Windows',
        LOCALAPPDATA: 'C:\\Users\\ada\\AppData\\Local',
      },
    })
    expect(JSON.stringify(launched.options[0])).not.toContain('sk-secret')
  })
})
