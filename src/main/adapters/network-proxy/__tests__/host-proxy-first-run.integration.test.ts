import { fromPartial } from '@total-typescript/shoehorn'
import { afterAll, afterEach, beforeAll, expect, it } from 'vitest'
import type { StartedDesktopShellEnvironment } from '../../../desktop-shell-environment-start'
import { installPiRuntimeIntegration } from '../../../runtime-pi-integration'
import { hydrateSessionHostShellEnvironment } from '../../../session-host-run'
import { askModel } from '../../pi/__tests__/pi-model-request.test-support'
import { piSettingsFile, writePiSettingsContent } from '../../pi/pi-http-proxy-setting'
import { hostProxyApplied, loadedNetworkProxy, setHostProxySetting } from '../network-proxy-module'
import {
  closeTestServers,
  MODEL_HOST,
  snapshotFetchGlobals,
  startRoutingProxy,
  startTarget,
} from './host-proxy.test-support'

let restoreFetchGlobals: () => void = () => undefined
beforeAll(() => {
  restoreFetchGlobals = snapshotFetchGlobals()
})
afterEach(async () => {
  await setHostProxySetting(undefined)
  await closeTestServers()
})
afterAll(() => restoreFetchGlobals())

// ADR 0107: a Run waits for the first apply, and that apply includes Pi's saved `httpProxy`.
it("sends the first Run's first request through Pi's saved proxy", async () => {
  const proxy = await startRoutingProxy(await startTarget())
  writePiSettingsContent(piSettingsFile(), JSON.stringify({ httpProxy: proxy.origin }))
  // A cached login-shell environment: in at once, with no proxy variables.
  const cached = fromPartial<StartedDesktopShellEnvironment>({
    ready: Promise.resolve(),
    refreshed: Promise.resolve(),
  })

  void hydrateSessionHostShellEnvironment(() => cached)
  const undo = await installPiRuntimeIntegration()
  await hostProxyApplied()
  const inUse = loadedNetworkProxy()?.activeHostProxy()?.httpsProxy
  const reply = await askModel(`http://${MODEL_HOST}/v1`)
  undo()

  expect(inUse).toBe(proxy.origin)
  expect(reply.errorMessage).toBeUndefined()
  expect(proxy.forwarded).toEqual([{ method: 'CONNECT', target: `${MODEL_HOST}:80` }])
})
