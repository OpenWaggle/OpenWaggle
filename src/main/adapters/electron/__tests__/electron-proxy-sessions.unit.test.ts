import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { ShellProxyRules } from '../../network-proxy/shell-session-proxy'

const electron = vi.hoisted(() => {
  const partitions: unknown[][] = []
  const login: ((...args: unknown[]) => void)[] = []
  return { setProxy: vi.fn(async (_rules: unknown) => undefined), partitions, login }
})

vi.mock('electron', () => ({
  app: {
    on: (event: string, listener: (...args: unknown[]) => void) => {
      if (event === 'login') electron.login.push(listener)
    },
  },
  session: {
    defaultSession: { setProxy: electron.setProxy },
    fromPartition: (...args: unknown[]) => {
      electron.partitions.push(args)
      return { setProxy: electron.setProxy }
    },
  },
}))

const { electronProxySessions } = await import('../electron-proxy-sessions')

/** A sign-in request as Electron's `login` event gives it. */
function login(authInfo: { isProxy: boolean; host: string; port: number }) {
  const event = { preventDefault: vi.fn() }
  const callback = vi.fn()
  for (const listener of electron.login) listener(event, null, null, authInfo, callback)
  return { prevented: event.preventDefault.mock.calls.length > 0, answer: callback.mock.calls }
}

beforeEach(() => {
  electron.setProxy.mockClear()
  electron.partitions.length = 0
  electron.login.length = 0
})

// ADR 0107: Electron's side of the Host's proxy is only Electron's calls; the rules are data.
describe("Electron's sessions behind the Host's proxy", () => {
  it("gives the rules to the default session and electron-updater's", async () => {
    const rules: ShellProxyRules = {
      mode: 'fixed_servers',
      proxyRules: 'http=http://p:1',
      proxyBypassRules: '',
    }
    await electronProxySessions.setProxy(rules)

    expect(electron.partitions).toEqual([['electron-updater', { cache: false }]])
    expect(electron.setProxy.mock.calls).toEqual([[rules], [rules]])
  })

  it("answers a proxy's sign-in with the module's credentials, or turns it down", () => {
    const answer = vi.fn((request: { host: string }) =>
      request.host === 'proxy.example' ? { username: 'ana', password: 'pa ss' } : null,
    )
    electronProxySessions.answerProxySignIn(answer)

    expect(login({ isProxy: true, host: 'proxy.example', port: 3128 })).toEqual({
      prevented: true,
      answer: [['ana', 'pa ss']],
    })
    expect(login({ isProxy: true, host: 'evil.example', port: 3128 })).toEqual({
      prevented: true,
      answer: [[]],
    })
  })

  it("leaves a website's sign-in to Chromium and does not ask the module", () => {
    const answer = vi.fn(() => null)
    electronProxySessions.answerProxySignIn(answer)

    expect(login({ isProxy: false, host: 'site.example', port: 443 })).toEqual({
      prevented: false,
      answer: [],
    })
    expect(answer).not.toHaveBeenCalled()
  })
})
