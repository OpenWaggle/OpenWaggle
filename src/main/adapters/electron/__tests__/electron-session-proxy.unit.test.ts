import { fromPartial } from '@total-typescript/shoehorn'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { HostProxy } from '../../../host-proxy-environment'
import {
  applyElectronSessionProxy,
  type ElectronSessions,
  proxySignIn,
} from '../electron-session-proxy'

const electron = vi.hoisted(() => {
  const partitions: string[] = []
  const login: ((...args: unknown[]) => void)[] = []
  return { setProxy: vi.fn(async (_config: unknown) => undefined), partitions, login }
})

/** The desktop app's `app` and `session`, as it hands them to the network proxy module. */
const SESSIONS = fromPartial<ElectronSessions>({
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
})

const apply = (proxy: HostProxy | null) => applyElectronSessionProxy(SESSIONS, proxy)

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
  await apply(null)
  electron.setProxy.mockClear()
  electron.partitions.length = 0
})

describe("Electron's sessions behind the Host's proxy", () => {
  it('answers no sign-in, and throws nothing, for credentials that do not decode', async () => {
    const address = 'http://ana:pa%zz@proxy.example:3128'
    await apply({ ...PROXY, httpProxy: address, httpsProxy: address })

    expect(proxySignIn({ isProxy: true, host: 'proxy.example', port: 3128 }, 'updater')).toBeNull()
  })

  it('sends both sessions through the proxy, NO_PROXY and loopback direct', async () => {
    await apply(PROXY)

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
    await apply(PROXY)
    await apply(null)

    expect(electron.setProxy).toHaveBeenLastCalledWith({ mode: 'system' })
  })

  it('gives Chromium valid rules for a host with a port, an IPv6 address and a CIDR range', async () => {
    await apply({
      ...PROXY,
      noProxy: 'corp.example:8443,10.0.0.0/8,fd00::/8,[::1]:8080,10.1.2.3:80,::1',
    })

    expect(electron.setProxy).toHaveBeenLastCalledWith(
      expect.objectContaining({
        proxyBypassRules:
          'corp.example:8443,*.corp.example:8443,10.0.0.0/8,fd00::/8,[::1]:8080,10.1.2.3:80,[::1]',
      }),
    )
  })

  it('gives the credentials only to the proxy in use, at its host and port', async () => {
    await apply(PROXY)
    const proxy = { isProxy: true, host: 'proxy.example', port: 3128 }

    expect(proxySignIn({ ...proxy, port: 8080 }, 'updater')).toBeNull()
    expect(proxySignIn({ ...proxy, host: 'evil.example' }, 'updater')).toBeNull()
    expect(proxySignIn({ ...proxy, isProxy: false }, 'updater')).toBeNull()
    expect(proxySignIn(proxy, 'updater')).toEqual({ username: 'ana', password: 'pa ss' })
    expect(signIn(proxy)).toEqual({ prevented: true, answer: [['ana', 'pa ss']] })
    // Another proxy that asks is turned down; a website that asks is left to Chromium.
    expect(signIn({ isProxy: true, host: 'evil.example', port: 3128 })).toEqual({
      prevented: true,
      answer: [[]],
    })
    expect(signIn({ isProxy: false, host: 'proxy.example', port: 3128 })).toEqual({
      prevented: false,
      answer: [],
    })
  })

  // A wrong saved password must not be sent again and again: a corporate proxy may lock the account.
  it('answers once per host and port for each proxy applied, then turns the request down', async () => {
    await apply(PROXY)
    const proxy = { isProxy: true, host: 'proxy.example', port: 3128 }

    expect(signIn(proxy).answer).toEqual([['ana', 'pa ss']])
    expect(signIn(proxy)).toEqual({ prevented: true, answer: [[]] })
    expect(proxySignIn(proxy, 'updater')).not.toBeNull()
    expect(proxySignIn(proxy, 'updater')).toBeNull()

    await apply(PROXY)
    expect(signIn(proxy).answer).toEqual([['ana', 'pa ss']])
  })

  it('answers no credentials request once the proxy is cleared, or for one without them', async () => {
    await apply(PROXY)
    await apply(null)
    expect(proxySignIn({ isProxy: true, host: 'proxy.example', port: 3128 }, 'updater')).toBeNull()

    await apply({
      ...PROXY,
      httpProxy: 'http://proxy.example:3128',
      httpsProxy: 'http://proxy.example:3128',
    })
    expect(signIn({ isProxy: true, host: 'proxy.example', port: 3128 })).toEqual({
      prevented: true,
      answer: [[]],
    })
  })
})
