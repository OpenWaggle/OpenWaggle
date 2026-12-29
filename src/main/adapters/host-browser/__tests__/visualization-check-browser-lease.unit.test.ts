import * as Effect from 'effect/Effect'
import { fromPartial } from '@total-typescript/shoehorn'
import type { Browser } from 'playwright-core'
import { describe, expect, it } from 'vitest'
import type { HostBrowserInstallBegin } from '../host-browser-install-begin'
import { acquireVisualizationBrowser } from '../visualization-check-browser-lease'

const EXECUTABLE = { executablePath: '/browsers/chrome', title: 'Chrome' } as const

function connectedBrowser(connected: boolean) {
  return fromPartial<Browser>({ isConnected: () => connected })
}

function source(
  overrides: {
    readonly running?: Browser | null
    readonly canLaunch?: Effect.Effect<void, Error>
    readonly begin?: HostBrowserInstallBegin
    readonly launched?: Browser
    readonly launchFails?: Error
  } = {},
) {
  const seen = { began: 0, launched: 0, touched: 0 }
  const lease = acquireVisualizationBrowser({
    running: () => overrides.running ?? null,
    canLaunch: overrides.canLaunch ?? Effect.void,
    begin: Effect.sync(() => {
      seen.began += 1
      return overrides.begin ?? { kind: 'ready', executable: EXECUTABLE }
    }),
    launch: () =>
      Effect.suspend(() => {
        seen.launched += 1
        return overrides.launchFails === undefined
          ? Effect.succeed(overrides.launched ?? connectedBrowser(true))
          : Effect.fail(overrides.launchFails)
      }),
    touch: () => {
      seen.touched += 1
    },
  })
  return { lease, seen }
}

describe('the browser lease of a Visualization check', () => {
  it('is the running browser, kept from closing, with no download touched', async () => {
    const running = connectedBrowser(true)
    const { lease, seen } = source({ running })

    expect(await Effect.runPromise(lease)).toEqual({ state: 'ready', browser: running })
    expect(seen).toEqual({ began: 0, launched: 0, touched: 1 })
  })

  it('launches an installed browser when none runs, or when the running one is gone', async () => {
    const launched = connectedBrowser(true)
    const { lease, seen } = source({ running: connectedBrowser(false), launched })

    expect(await Effect.runPromise(lease)).toEqual({ state: 'ready', browser: launched })
    expect(seen.launched).toBe(1)
    expect(seen.touched).toBe(1)
  })

  it('is installing, with the progress, while the download runs, without launching', async () => {
    const { lease, seen } = source({ begin: { kind: 'installing', progress: '40% of 90 MiB' } })

    expect(await Effect.runPromise(lease)).toEqual({
      state: 'installing',
      progress: '40% of 90 MiB',
    })
    expect(seen.launched).toBe(0)
  })

  it('is unavailable with the reason of a failed download', async () => {
    const { lease } = source({ begin: { kind: 'failed', reason: 'no space left' } })

    expect(await Effect.runPromise(lease)).toEqual({
      state: 'unavailable',
      reason: 'no space left',
    })
  })

  it('is unavailable where this host cannot run the browser, before any download', async () => {
    const { lease, seen } = source({ canLaunch: Effect.fail(new Error('headless is off')) })

    expect(await Effect.runPromise(lease)).toEqual({
      state: 'unavailable',
      reason: 'headless is off',
    })
    expect(seen.began).toBe(0)
  })

  it('is unavailable when the installed browser does not launch', async () => {
    const { lease } = source({ launchFails: new Error('missing libnss3') })

    expect(await Effect.runPromise(lease)).toEqual({
      state: 'unavailable',
      reason: 'missing libnss3',
    })
  })
})
