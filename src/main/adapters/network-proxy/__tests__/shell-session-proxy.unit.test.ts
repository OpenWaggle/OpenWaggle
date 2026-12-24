import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { HostProxy } from '../../../host-proxy-environment'
import type { ShellProxyRules, ShellProxyShape } from '../../../ports/desktop-shell/shell-proxy'
import { applyShellSessionProxy, proxySignIn } from '../shell-session-proxy'

type Answer = Parameters<ShellProxyShape['answerProxySignIn']>[0]

const shell = vi.hoisted(() => {
  const answers: Answer[] = []
  return { setProxy: vi.fn(async (_rules: ShellProxyRules) => undefined), answers }
})

/** The desktop shell's sessions, as the desktop composition hands them to the module. */
const SESSIONS: ShellProxyShape = {
  setProxy: shell.setProxy,
  answerProxySignIn: (answer) => {
    shell.answers.push(answer)
  },
}

const apply = (proxy: HostProxy | null) => applyShellSessionProxy(SESSIONS, proxy)

const PROXY: HostProxy = {
  source: 'settings',
  httpProxy: 'http://ana:pa%20ss@proxy.example:3128',
  httpsProxy: 'http://ana:pa%20ss@proxy.example:3128',
  noProxy: 'corp.example,.internal.example,localhost,127.0.0.1,::1',
}

/** A sign-in request as the shell's sessions get it: answered by the module, or turned down. */
function signIn(request: { isProxy: boolean; host: string; port: number }) {
  return shell.answers.map((answer) => answer(request))
}

beforeEach(async () => {
  await apply(null)
  shell.setProxy.mockClear()
})

describe("the desktop shell's sessions behind the Host's proxy", () => {
  it('answers no sign-in, and throws nothing, for credentials that do not decode', async () => {
    const address = 'http://ana:pa%zz@proxy.example:3128'
    await apply({ ...PROXY, httpProxy: address, httpsProxy: address })

    expect(proxySignIn({ isProxy: true, host: 'proxy.example', port: 3128 }, 'updater')).toBeNull()
  })

  it('sends both sessions through the proxy, NO_PROXY and loopback direct', async () => {
    await apply(PROXY)

    expect(shell.setProxy).toHaveBeenCalledOnce()
    expect(shell.setProxy).toHaveBeenLastCalledWith({
      mode: 'fixed_servers',
      proxyRules: 'http=http://proxy.example:3128;https=http://proxy.example:3128',
      proxyBypassRules:
        'corp.example,*.corp.example,internal.example,*.internal.example,localhost,*.localhost,127.0.0.1,[::1]',
    })
  })

  it("follows the system's proxy settings again once the proxy is cleared", async () => {
    await apply(PROXY)
    await apply(null)

    expect(shell.setProxy).toHaveBeenLastCalledWith({ mode: 'system' })
  })

  it('gives Chromium valid rules for a host with a port, an IPv6 address and a CIDR range', async () => {
    await apply({
      ...PROXY,
      noProxy: 'corp.example:8443,10.0.0.0/8,fd00::/8,[::1]:8080,10.1.2.3:80,::1',
    })

    expect(shell.setProxy).toHaveBeenLastCalledWith(
      expect.objectContaining({
        proxyBypassRules:
          'corp.example:8443,*.corp.example:8443,10.0.0.0/8,fd00::/8,[::1]:8080,10.1.2.3:80,[::1]',
      }),
    )
  })

  it('drops a NO_PROXY entry with a ; from the bypass rules', async () => {
    await apply({ ...PROXY, noProxy: 'corp.example,a;https=evil,localhost' })

    expect(shell.setProxy).toHaveBeenLastCalledWith(
      expect.objectContaining({
        proxyBypassRules: 'corp.example,*.corp.example,localhost,*.localhost',
      }),
    )
  })

  // Electron may name an IPv6 proxy host with or without the brackets its URL has.
  it('answers the sign-in of a proxy on an IPv6 literal', async () => {
    const address = 'http://ana:pa%20ss@[fd00::5]:3128'
    await apply({ ...PROXY, httpProxy: address, httpsProxy: address })

    expect(proxySignIn({ isProxy: true, host: 'fd00::5', port: 3128 }, 'app')).toEqual({
      username: 'ana',
      password: 'pa ss',
    })
    expect(proxySignIn({ isProxy: true, host: '[fd00::5]', port: 3128 }, 'updater')).toEqual({
      username: 'ana',
      password: 'pa ss',
    })
  })

  it('gives the credentials only to the proxy in use, at its host and port', async () => {
    await apply(PROXY)
    const proxy = { isProxy: true, host: 'proxy.example', port: 3128 }

    expect(proxySignIn({ ...proxy, port: 8080 }, 'updater')).toBeNull()
    expect(proxySignIn({ ...proxy, host: 'evil.example' }, 'updater')).toBeNull()
    expect(proxySignIn({ ...proxy, isProxy: false }, 'updater')).toBeNull()
    expect(proxySignIn(proxy, 'updater')).toEqual({ username: 'ana', password: 'pa ss' })
    expect(signIn(proxy)).toEqual([{ username: 'ana', password: 'pa ss' }])
    // Another proxy that asks, or a website, gets no credentials.
    expect(signIn({ isProxy: true, host: 'evil.example', port: 3128 })).toEqual([null])
    expect(signIn({ isProxy: false, host: 'proxy.example', port: 3128 })).toEqual([null])
  })

  // A wrong saved password must not be sent again and again: a corporate proxy may lock the account.
  it('answers once per host and port for each proxy applied, then turns the request down', async () => {
    await apply(PROXY)
    const proxy = { isProxy: true, host: 'proxy.example', port: 3128 }

    expect(signIn(proxy)).toEqual([{ username: 'ana', password: 'pa ss' }])
    expect(signIn(proxy)).toEqual([null])
    expect(proxySignIn(proxy, 'updater')).not.toBeNull()
    expect(proxySignIn(proxy, 'updater')).toBeNull()

    await apply(PROXY)
    expect(signIn(proxy)).toEqual([{ username: 'ana', password: 'pa ss' }])
    // The shell was asked once to answer sign-in requests, however often a proxy was applied.
    expect(shell.answers).toHaveLength(1)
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
    expect(signIn({ isProxy: true, host: 'proxy.example', port: 3128 })).toEqual([null])
  })
})
