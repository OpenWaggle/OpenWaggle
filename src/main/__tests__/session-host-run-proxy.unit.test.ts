import { fromPartial } from '@total-typescript/shoehorn'
import { expect, it, vi } from 'vitest'
import { hostProxyApplied } from '../adapters/network-proxy/network-proxy-module'
import type { StartedDesktopShellEnvironment } from '../desktop-shell-environment-start'
import { hydrateSessionHostShellEnvironment } from '../session-host-run'

/** Whether `promise` settles once the pending callbacks have run. */
async function settled(promise: Promise<unknown>) {
  let done = false
  void promise.then(() => {
    done = true
  })
  await new Promise((resolve) => setImmediate(resolve))
  return done
}

// ADR 0107: a Run must not send its first model request before the proxy from the login shell is in.
it("holds the Session Host's Runs until the proxy is applied from the login-shell environment", async () => {
  let shellReady = () => undefined
  const ready = new Promise<void>((resolve) => {
    shellReady = () => {
      resolve()
      return undefined
    }
  })
  const start = vi.fn(() =>
    fromPartial<StartedDesktopShellEnvironment>({ ready, refreshed: new Promise(() => undefined) }),
  )

  void hydrateSessionHostShellEnvironment(start)

  expect(await settled(hostProxyApplied())).toBe(false)
  shellReady()
  expect(await settled(hostProxyApplied())).toBe(true)
})
