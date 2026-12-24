import { beforeEach, expect, it, vi } from 'vitest'

type SignIn = { username: string; password: string } | null

const mocks = vi.hoisted(() => {
  const login: ((...args: unknown[]) => void)[] = []
  return { login, signIn: vi.fn<(authInfo: unknown, asker: string) => SignIn>(() => null) }
})

vi.mock('electron-updater', () => ({
  autoUpdater: {
    on: (event: string, listener: (...args: unknown[]) => void) => {
      if (event === 'login') mocks.login.push(listener)
    },
  },
}))
vi.mock('../electron-session-proxy', () => ({ proxySignIn: mocks.signIn }))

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
