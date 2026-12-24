import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { HostProxy } from '../../../host-proxy-environment'

const electron = vi.hoisted(() => {
  const partitions: string[] = []
  const login: ((...args: unknown[]) => void)[] = []
  return { setProxy: vi.fn(async (_config: unknown) => undefined), partitions, login }
})

vi.mock('electron', () => ({
  app: {
    on: (event: string, listener: (...args: unknown[]) => void) => {
      if (event === 'login') electron.login.push(listener)
    },
  },
  session: {
    defaultSession: { setProxy: electron.setProxy },
    fromPartition: (partition: string) => {
      electron.partitions.push(partition)
      return { setProxy: electron.setProxy }
    },
  },
}))

const { applyElectronSessionProxy, proxySignIn } = await import('../electron-session-proxy')

const PROXY: HostProxy = {
  source: 'settings',
  httpProxy: 'http://ana:pa%20ss@proxy.example:3128',
  httpsProxy: 'http://ana:pa%20ss@proxy.example:3128',
  noProxy: 'corp.example,.internal.example,localhost,127.0.0.1,::1',
}

/** A credentials request as Electron's `login` event gives it. */
function signIn(authInfo: { isProxy: boolean; host: string; port: number }) {
  const event = { preventDefault: vi.fn() }
  const callback = vi.fn()
  for (const listener of electron.login) listener(event, null, null, authInfo, callback)
  return { prevented: event.preventDefault.mock.calls.length > 0, answer: callback.mock.calls }
}

beforeEach(async () => {
  await applyElectronSessionProxy(null)
  electron.setProxy.mockClear()
  electron.partitions.length = 0
})

describe("Electron's sessions behind the Host's proxy", () => {
  it('answers no sign-in, and throws nothing, for credentials that do not decode', async () => {
    const address = 'http://ana:pa%zz@proxy.example:3128'
    await applyElectronSessionProxy({ ...PROXY, httpProxy: address, httpsProxy: address })

    expect(proxySignIn({ isProxy: true, host: 'proxy.example', port: 3128 })).toBeNull()
  })

  it('sends both sessions through the proxy, NO_PROXY and loopback direct', async () => {
    await applyElectronSessionProxy(PROXY)

    expect(electron.partitions).toEqual(['electron-updater'])
    expect(electron.setProxy).toHaveBeenCalledTimes(2)
    expect(electron.setProxy).toHaveBeenLastCalledWith({
      mode: 'fixed_servers',
      proxyRules: 'http=http://proxy.example:3128;https=http://proxy.example:3128',
      proxyBypassRules:
        'corp.example,*.corp.example,internal.example,*.internal.example,localhost,*.localhost,127.0.0.1,[::1]',
    })
  })

  it("follows the system's proxy settings again once the proxy is cleared", async () => {
    await applyElectronSessionProxy(PROXY)
    await applyElectronSessionProxy(null)

    expect(electron.setProxy).toHaveBeenLastCalledWith({ mode: 'system' })
  })

  it('gives the credentials only to the proxy in use, at its host and port', async () => {
    await applyElectronSessionProxy(PROXY)
    const proxy = { isProxy: true, host: 'proxy.example', port: 3128 }

    expect(proxySignIn(proxy)).toEqual({ username: 'ana', password: 'pa ss' })
    expect(signIn(proxy)).toEqual({ prevented: true, answer: [['ana', 'pa ss']] })
    expect(proxySignIn({ ...proxy, port: 8080 })).toBeNull()
    expect(proxySignIn({ ...proxy, host: 'evil.example' })).toBeNull()
    expect(proxySignIn({ ...proxy, isProxy: false })).toBeNull()
    expect(signIn({ isProxy: true, host: 'evil.example', port: 3128 })).toEqual({
      prevented: false,
      answer: [],
    })
    expect(signIn({ isProxy: false, host: 'proxy.example', port: 3128 })).toEqual({
      prevented: false,
      answer: [],
    })
  })

  it('answers no credentials request once the proxy is cleared, or for one without them', async () => {
    await applyElectronSessionProxy(PROXY)
    await applyElectronSessionProxy(null)
    expect(proxySignIn({ isProxy: true, host: 'proxy.example', port: 3128 })).toBeNull()

    await applyElectronSessionProxy({
      ...PROXY,
      httpProxy: 'http://proxy.example:3128',
      httpsProxy: 'http://proxy.example:3128',
    })
    expect(signIn({ isProxy: true, host: 'proxy.example', port: 3128 })).toEqual({
      prevented: false,
      answer: [],
    })
  })
})
