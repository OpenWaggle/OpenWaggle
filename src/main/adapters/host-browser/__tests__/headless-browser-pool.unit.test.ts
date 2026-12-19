import { fromPartial } from '@total-typescript/shoehorn'
import { Effect } from 'effect'
import * as Option from 'effect/Option'
import { describe, expect, it, vi } from 'vitest'
import { HEADLESS_TABS_PER_SESSION } from '../headless-browser-tabs'
import type { HostBrowserInstallShape } from '../host-browser-install'
import {
  HostBrowserRootError,
  hostBrowserLaunchPrecondition,
} from '../host-headless-browser-launch'
import { EXECUTABLE, headlessBrowser, otherScope, scope } from './headless-browser-test-harness'

describe('the Host headless browser pool', () => {
  it('makes one tab of a page the agent opens, with one set of page listeners', async () => {
    const { service, browsers } = headlessBrowser()

    const opened = await Effect.runPromise(service.open(scope, { url: 'http://127.0.0.1:1/' }))

    const page = browsers[0]?.contexts[0]?.pages[0]
    expect(page?.listenerCount('console')).toBe(1)
    expect(page?.listenerCount('requestfinished')).toBe(1)
    const status = await Effect.runPromise(service.status(scope, {}))
    expect(status.tabId).toBe(opened.tabId)
  })

  // Review round 2 of #663: a page that kept opening popups grew a Session's tabs without bound.
  it("closes the oldest popups past the tabs a Session keeps, and keeps the agent's tab", async () => {
    const { service, browsers } = headlessBrowser()
    const opened = await Effect.runPromise(service.open(scope, { url: 'http://127.0.0.1:1/' }))
    const context = browsers[0]?.contexts[0]
    const popups = Array.from({ length: HEADLESS_TABS_PER_SESSION + 2 }, () => context?.popup())

    const open = context?.pages.filter((page) => !page.closed) ?? []
    expect(open).toHaveLength(HEADLESS_TABS_PER_SESSION)
    expect(popups.slice(0, 3).every((page) => page?.closed)).toBe(true)
    expect(popups.at(-1)?.closed).toBe(false)
    const agentTab = await Effect.runPromise(service.status(scope, { tabId: opened.tabId ?? '' }))
    expect(agentTab.available).toBe(true)
  })

  it("waits for the download in each Session at once, not behind another Session's wait", async () => {
    let finish: () => void = () => undefined
    const downloaded = new Promise<void>((resolve) => {
      finish = resolve
    })
    let waiting = 0
    const install = fromPartial<HostBrowserInstallShape>({
      installed: Effect.succeed(Option.none()),
      executable: (notify: (message: string) => void) =>
        Effect.gen(function* () {
          notify('downloading')
          waiting += 1
          yield* Effect.promise(() => downloaded)
          return EXECUTABLE
        }),
    })
    const { service, browsers } = headlessBrowser({ install })

    const first = Effect.runPromise(service.open(scope, { url: 'http://127.0.0.1:1/' }))
    const second = Effect.runPromise(service.open(otherScope, { url: 'http://127.0.0.1:1/' }))
    await vi.waitFor(() => expect(waiting).toBe(2))
    finish()
    await Promise.all([first, second])

    expect(browsers).toHaveLength(1)
  })

  it('refuses a root Host before it downloads anything', async () => {
    let downloads = 0
    const install = fromPartial<HostBrowserInstallShape>({
      installed: Effect.succeed(Option.none()),
      executable: () =>
        Effect.sync(() => {
          downloads += 1
          return EXECUTABLE
        }),
    })
    const root = { platform: 'linux' as const, userId: 0, sandboxSetting: undefined }
    const { service, browsers } = headlessBrowser({
      install,
      canLaunch: hostBrowserLaunchPrecondition(root),
    })

    const refused = await Effect.runPromise(
      Effect.flip(service.open(scope, { url: 'http://127.0.0.1:1/' })),
    )

    expect(refused).toBeInstanceOf(HostBrowserRootError)
    expect(downloads).toBe(0)
    expect(browsers).toHaveLength(0)
  })

  it('closes a browser no Session used for its idle time, and launches it again on demand', async () => {
    const { service, browsers } = headlessBrowser({ idleCloseMs: 20 })
    await Effect.runPromise(service.open(scope, { url: 'http://127.0.0.1:1/' }))

    await vi.waitFor(() => expect(browsers[0]?.closes).toBe(1))

    const status = await Effect.runPromise(service.status(scope, {}))
    expect(status.available).toBe(false)
    await Effect.runPromise(service.open(scope, { url: 'http://127.0.0.1:1/' }))
    expect(browsers).toHaveLength(2)
  })

  it('forgets the tabs of a browser that went away, and launches it again on demand', async () => {
    const { service, browsers } = headlessBrowser()
    await Effect.runPromise(service.open(scope, { url: 'http://127.0.0.1:1/' }))

    const crashed = browsers[0]
    if (crashed) crashed.connected = false
    crashed?.emit('disconnected')

    const status = await Effect.runPromise(service.status(scope, {}))
    expect(status.available).toBe(false)
    await Effect.runPromise(service.open(scope, { url: 'http://127.0.0.1:1/' }))
    expect(browsers).toHaveLength(2)
  })
})
