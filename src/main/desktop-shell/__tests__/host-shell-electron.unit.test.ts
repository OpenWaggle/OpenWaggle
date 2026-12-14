import { beforeAll, describe, expect, it, vi } from 'vitest'

const shell = vi.hoisted(() => {
  const trashed: string[] = []
  const opened: string[] = []
  return { trashed, opened }
})

vi.mock('electron', () => ({
  app: {
    getPath: (name: string) => `/electron/${name}`,
    getAppPath: () => '/electron/app-root',
    getVersion: () => '4.5.6-electron',
    isPackaged: true,
    commandLine: {
      hasSwitch: (name: string) => name === 'openwaggle-startup-timings',
      getSwitchValue: () => '',
    },
    hasSingleInstanceLock: () => true,
  },
  shell: {
    trashItem: async (target: string) => {
      shell.trashed.push(target)
    },
    openExternal: async (url: string) => {
      shell.opened.push(url)
    },
  },
  net: { fetch: vi.fn(), request: vi.fn() },
}))

const COLD_IMPORT_TIMEOUT_MS = 60_000

describe('the desktop app binds the Host shell to Electron (ADR 0084)', () => {
  beforeAll(async () => {
    vi.resetModules()
    await import('../host-shell-electron')
  }, COLD_IMPORT_TIMEOUT_MS)

  it('answers every slot Host code reads with Electron', async () => {
    const [paths, lifecycle, osShell, lock, runtime] = await Promise.all([
      import('../../host-shell/app-paths'),
      import('../../host-shell/app-lifecycle'),
      import('../../host-shell/os-shell'),
      import('../../host-shell/instance-lock'),
      import('../../host-shell/child-runtime'),
    ])

    expect(paths.appPaths.userData()).toBe('/electron/userData')
    expect(paths.appPaths.appRoot()).toBe('/electron/app-root')
    expect(lifecycle.appLifecycle.version()).toBe('4.5.6-electron')
    expect(lifecycle.appLifecycle.isPackaged()).toBe(true)
    expect(lifecycle.appLifecycle.commandLine.hasSwitch('openwaggle-startup-timings')).toBe(true)
    await osShell.osShell.trashItem('/tmp/gone')
    expect(shell.trashed).toEqual(['/tmp/gone'])
    expect(await lock.desktopInstanceLock.hasSingleInstanceLock()).toBe(true)
    expect(runtime.childScriptRuntime.environment({})).toEqual({ ELECTRON_RUN_AS_NODE: '1' })
  })

  it('opens a page through Electron rather than printing it', async () => {
    const { openExternal } = await import('../../host-shell/desktop-ui')
    await openExternal('https://example.com/sign-in')
    expect(shell.opened).toEqual(['https://example.com/sign-in'])
  })
})
