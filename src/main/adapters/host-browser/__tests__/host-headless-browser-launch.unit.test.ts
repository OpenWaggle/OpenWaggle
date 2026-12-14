import { Effect } from 'effect'
import { describe, expect, it } from 'vitest'
import {
  HostBrowserRootError,
  hostBrowserLaunchFailure,
  launchHostHeadlessBrowser,
} from '../host-headless-browser-launch'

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
})
