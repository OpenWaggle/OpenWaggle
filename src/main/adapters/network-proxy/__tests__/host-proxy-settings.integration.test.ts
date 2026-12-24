import { chmodSync, statSync } from 'node:fs'
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { liveProcessEnvironment } from '../../../env'
import { PROXY_VARIABLES } from '../../../host-proxy-environment'
import { fromPartial } from '@total-typescript/shoehorn'
import type { ShellProxyShape } from '../../../ports/desktop-shell/shell-proxy'
import {
  piSettingsFile,
  readPiHttpProxySetting,
  writePiSettingsContent,
} from '../../pi/pi-http-proxy-setting'
import {
  applyPiNetworkProxy,
  loadedNetworkProxy,
  readNetworkProxyState,
  refreshHostProxy,
  saveNetworkProxy,
  setHostProxySetting,
} from '../network-proxy-module'
import { askModel } from '../../pi/__tests__/pi-model-request.test-support'
import {
  closedPort,
  closeTestServers,
  GITHUB_HOST,
  MODEL_HOST,
  readPullRequest,
  snapshotFetchGlobals,
  startRoutingProxy,
  startTarget,
} from './host-proxy.test-support'

const PASSWORD = 'tr0ub4dor-proxy-secret'

let restoreFetchGlobals: () => void = () => undefined
beforeAll(() => {
  restoreFetchGlobals = snapshotFetchGlobals()
})
afterEach(async () => {
  vi.restoreAllMocks()
  for (const name of PROXY_VARIABLES) Reflect.deleteProperty(liveProcessEnvironment(), name)
  await saveNetworkProxy('')
  await setHostProxySetting(undefined)
  await closeTestServers()
})
afterAll(() => restoreFetchGlobals())

/** Every line the Host's loggers write, as text. */
function captureLogs() {
  const lines: string[] = []
  for (const level of ['debug', 'info', 'warn', 'error'] as const) {
    vi.spyOn(console, level).mockImplementation((...args: unknown[]) => {
      lines.push(JSON.stringify(args))
    })
  }
  return lines
}

describe('Settings > Connections > Network proxy', () => {
  it("saves Pi's httpProxy and applies it with no restart", async () => {
    const proxy = await startRoutingProxy(await startTarget())

    const saved = await saveNetworkProxy(`127.0.0.1:${proxy.port}`)
    const reply = await askModel(`http://${MODEL_HOST}/v1`)

    expect(saved).toEqual({
      ok: true,
      state: {
        saved: `http://127.0.0.1:${proxy.port}`,
        environment: null,
        active: { address: `http://127.0.0.1:${proxy.port}`, source: 'settings' },
        problem: null,
      },
    })
    expect(await readPiHttpProxySetting()).toBe(`http://127.0.0.1:${proxy.port}`)
    expect(reply.stopReason).toBe('stop')
    expect(proxy.forwarded).toHaveLength(1)

    await saveNetworkProxy('')
    expect(await readPiHttpProxySetting()).toBeUndefined()
    expect(loadedNetworkProxy()?.activeHostProxy()).toBeNull()
  })

  it('names a wrong proxy in every error, and never shows its password', async () => {
    const logs = captureLogs()
    const port = await closedPort()
    const address = `http://ana:${PASSWORD}@127.0.0.1:${port}`
    await startTarget()

    const saved = await saveNetworkProxy(address)
    const reply = await askModel(`http://${MODEL_HOST}/v1`)
    const github = await readPullRequest(`http://${GITHUB_HOST}`)
    const refused = await saveNetworkProxy(`socks5://ana:${PASSWORD}@127.0.0.1:1080`)
    const state = await readNetworkProxyState()

    const named = `The proxy http://***@127.0.0.1:${port} failed`
    expect(saved.ok).toBe(true)
    expect(reply.errorMessage).toContain(named)
    expect(github.ok ? null : github.failure.message).toContain(named)
    expect(refused).toEqual({
      ok: false,
      error:
        'The proxy socks5://***@127.0.0.1:1080 uses socks5. OpenWaggle supports http and https proxies.',
    })
    expect(state.saved).toBe(`http://***@127.0.0.1:${port}`)
    expect(logs.some((line) => line.includes('Requests go through a proxy'))).toBe(true)
    const shown = JSON.stringify({ saved, reply, github, refused, state, logs })
    expect(shown).not.toContain(PASSWORD)
  })

  // A password typed without percent-encoding, which may not parse: no path shows any part of it.
  it.each([
    'http://ana:S3cr/Et9@127.0.0.1:8080',
    'http://ana:S3cr@Et9@127.0.0.1:8080',
    'http://ana:S3cr#Et9@127.0.0.1:8080',
    'http://ana:S3cr?Et9@127.0.0.1:8080',
    'http://ana:S3cr%Et9@127.0.0.1:8080',
  ])('never shows the password of %s, saved, set by hand or in HTTPS_PROXY', async (address) => {
    const logs = captureLogs()

    const saved = await saveNetworkProxy(address)
    writePiSettingsContent(piSettingsFile(), JSON.stringify({ httpProxy: address }))
    await setHostProxySetting(await readPiHttpProxySetting())
    const byHand = await readNetworkProxyState()
    await setHostProxySetting(undefined)
    liveProcessEnvironment().HTTPS_PROXY = address
    await refreshHostProxy()
    const fromShell = await readNetworkProxyState()

    expect(byHand.saved).not.toBeNull()
    expect(JSON.stringify({ saved, byHand, fromShell, logs })).not.toMatch(/S3cr|Et9/u)
  })

  it('reports a proxy it could not apply, keeps the last one and tries again', async () => {
    const proxy = await startRoutingProxy(await startTarget())
    const setProxy = vi.fn<(config: unknown) => Promise<void>>(async () => {
      throw new Error('the session refused it')
    })
    await applyPiNetworkProxy(
      fromPartial<ShellProxyShape>({ answerProxySignIn: vi.fn(), setProxy }),
    )

    const failed = await saveNetworkProxy(proxy.origin)
    const afterFailure = await readNetworkProxyState()
    const environment = { ...liveProcessEnvironment() }
    setProxy.mockResolvedValue(undefined)
    const retried = await saveNetworkProxy(proxy.origin)
    await applyPiNetworkProxy(null)

    const problem = `The proxy ${proxy.origin} could not be applied: the session refused it`
    expect(failed).toEqual({
      ok: false,
      error: 'The address is saved, but it is not in use.',
      state: expect.objectContaining({ saved: proxy.origin, active: null, problem }),
    })
    expect(afterFailure).toMatchObject({ active: null, problem })
    expect(environment.HTTPS_PROXY).toBeUndefined()
    expect(retried).toMatchObject({
      ok: true,
      state: { active: { address: proxy.origin }, problem: null },
    })
  })

  // A Settings save may come before the desktop app hands its sessions over (ADR 0107).
  it("gives the shell's sessions a proxy that was applied before they were handed over", async () => {
    const proxy = await startRoutingProxy(await startTarget())
    const setProxy = vi.fn<ShellProxyShape['setProxy']>(async () => undefined)

    await saveNetworkProxy(proxy.origin)
    await applyPiNetworkProxy(
      fromPartial<ShellProxyShape>({ answerProxySignIn: vi.fn(), setProxy }),
    )
    await applyPiNetworkProxy(null)

    expect(setProxy).toHaveBeenCalledWith(
      expect.objectContaining({
        mode: 'fixed_servers',
        proxyRules: expect.stringContaining(proxy.origin),
      }),
    )
  })

  // An existing settings file keeps its mode, unless the saved address carries credentials.
  it('makes the settings file readable by its owner only once it holds a password', async () => {
    const file = piSettingsFile()
    writePiSettingsContent(file, '{}\n')
    chmodSync(file, 0o644)
    const mode = () => statSync(file).mode % 0o1000

    await saveNetworkProxy('http://proxy.example:3128')
    const withoutCredentials = mode()
    await saveNetworkProxy(`http://ana:${PASSWORD}@proxy.example:3128`)

    expect(withoutCredentials).toBe(0o644)
    expect(mode()).toBe(0o600)
  })
})
