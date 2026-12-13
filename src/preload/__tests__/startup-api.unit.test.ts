import { afterEach, describe, expect, it, vi } from 'vitest'

vi.mock('electron', () => ({
  ipcRenderer: { invoke: vi.fn(), on: vi.fn(), removeListener: vi.fn() },
  webUtils: { getPathForFile: vi.fn() },
}))

const originalArgv = process.argv

async function startupApiWithArgv(argv: readonly string[]) {
  process.argv = [...argv]
  vi.resetModules()
  const { startupApi } = await import('../startup-api')
  return startupApi
}

describe('startupApi.getHomeDirectory', () => {
  afterEach(() => {
    process.argv = originalArgv
  })

  it('returns the home directory main passed in the renderer arguments', async () => {
    const startupApi = await startupApiWithArgv([
      '/Applications/OpenWaggle.app',
      '--type=renderer',
      '--openwaggle-home-directory=/private/tmp/shots/home',
    ])
    expect(startupApi.getHomeDirectory()).toBe('/private/tmp/shots/home')
  })

  it('returns null when main passed no home directory', async () => {
    const startupApi = await startupApiWithArgv(['/Applications/OpenWaggle.app', '--type=renderer'])
    expect(startupApi.getHomeDirectory()).toBeNull()
  })
})

describe('startupApi.getWindowRole', () => {
  afterEach(() => {
    process.argv = originalArgv
  })

  it('names the Session pop-out main passed in the renderer arguments', async () => {
    const startupApi = await startupApiWithArgv([
      '/Applications/OpenWaggle.app',
      '--type=renderer',
      '--openwaggle-window-role=pop-out:session-7',
    ])
    expect(startupApi.getWindowRole()).toEqual({ kind: 'pop-out', sessionId: 'session-7' })
  })

  // The role is read once at load: the page cannot move a pop-out to another Session.
  it('keeps the role it read when the arguments change later', async () => {
    const startupApi = await startupApiWithArgv([
      '/Applications/OpenWaggle.app',
      '--openwaggle-window-role=pop-out:session-7',
    ])
    process.argv = ['/Applications/OpenWaggle.app', '--openwaggle-window-role=pop-out:other']
    expect(startupApi.getWindowRole()).toEqual({ kind: 'pop-out', sessionId: 'session-7' })
  })

  it('is the main window when main passed no role', async () => {
    const startupApi = await startupApiWithArgv(['/Applications/OpenWaggle.app', '--type=renderer'])
    expect(startupApi.getWindowRole()).toEqual({ kind: 'main' })
  })
})
