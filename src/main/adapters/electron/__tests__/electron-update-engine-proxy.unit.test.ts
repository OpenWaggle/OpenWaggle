import { beforeEach, expect, it, vi } from 'vitest'

type SignIn = { username: string; password: string } | null

const mocks = vi.hoisted(() => {
  const login: ((...args: unknown[]) => void)[] = []
  const signIn = vi.fn<(authInfo: unknown, asker: string) => SignIn>(() => null)
  /** The network proxy module, loaded only once a proxy is set. */
  const loaded: { current: { proxySignIn: typeof signIn } | null } = {
    current: { proxySignIn: signIn },
  }
  return { login, signIn, loaded }
})

vi.mock('electron-updater', () => ({
  autoUpdater: {
    on: (event: string, listener: (...args: unknown[]) => void) => {
      if (event === 'login') mocks.login.push(listener)
    },
  },
}))
vi.mock('../../network-proxy/network-proxy-module', () => ({
  loadedNetworkProxy: () => mocks.loaded.current,
}))

const { electronUpdateEngine } = await import('../electron-update-engine')

function askSignIn() {
  const callback = vi.fn()
  for (const listener of mocks.login) {
    listener({ isProxy: true, host: 'proxy', port: 3128 }, callback)
  }
  return callback.mock.calls
}

beforeEach(() => {
  electronUpdateEngine.configure({ feedChannel: 'latest', allowPrerelease: false })
})

// An unanswered request would leave the update check waiting for ever.
it("always answers electron-updater's proxy sign-in: the credentials, or none", () => {
  mocks.signIn.mockReturnValueOnce({ username: 'ana', password: 'pa ss' })

  expect(askSignIn()).toEqual([['ana', 'pa ss']])
  expect(askSignIn()).toEqual([[]])
  expect(mocks.signIn).toHaveBeenCalledWith({ isProxy: true, host: 'proxy', port: 3128 }, 'updater')
})

it('turns the sign-in down when no proxy module is loaded, since no proxy is set', () => {
  mocks.loaded.current = null

  expect(askSignIn()).toEqual([[]])
})
