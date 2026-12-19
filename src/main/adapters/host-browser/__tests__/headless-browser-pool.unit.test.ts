import { EventEmitter } from 'node:events'
import { SessionId } from '@shared/types/brand'
import { DEFAULT_SETTINGS } from '@shared/types/settings'
import { fromAny, fromPartial } from '@total-typescript/shoehorn'
import { Effect } from 'effect'
import * as Option from 'effect/Option'
import type { Browser } from 'playwright-core'
import { describe, expect, it, vi } from 'vitest'
import type { SettingsServiceShape } from '../../../services/settings-service'
import { makeHeadlessBrowserPreviewAutomationService } from '../headless-browser-preview-automation-service'
import type { HostBrowserInstallShape } from '../host-browser-install'
import {
  HostBrowserRootError,
  hostBrowserLaunchPrecondition,
} from '../host-headless-browser-launch'

/** A page as the pool and its tabs use it: events, an address, and nothing rendered. */
class FakePage extends EventEmitter {
  address = 'about:blank'
  url() {
    return this.address
  }
  isClosed() {
    return false
  }
  title() {
    return Promise.resolve('')
  }
  goto(url: string) {
    this.address = url
    return Promise.resolve(null)
  }
}

/** Emits `page` before `newPage` resolves, as Playwright's context does. */
class FakeContext extends EventEmitter {
  readonly pages: FakePage[] = []
  newPage() {
    const page = new FakePage()
    this.pages.push(page)
    this.emit('page', page)
    return Promise.resolve(page)
  }
}

class FakeBrowser extends EventEmitter {
  connected = true
  closes = 0
  readonly contexts: FakeContext[] = []
  isConnected() {
    return this.connected
  }
  newContext() {
    const context = new FakeContext()
    this.contexts.push(context)
    return Promise.resolve(context)
  }
  close() {
    this.closes += 1
    this.connected = false
    return Promise.resolve()
  }
}

const EXECUTABLE = { executablePath: '/host-browser/chrome-headless-shell', title: 'Chrome' }

const settings = fromPartial<SettingsServiceShape>({
  get: () => Effect.succeed({ ...DEFAULT_SETTINGS, enableAgentBrowserAccess: true }),
})
const scope = { sessionId: SessionId('pool-one'), workingPath: '/work' }
const otherScope = { sessionId: SessionId('pool-two'), workingPath: '/work' }

function installedBrowser() {
  return fromPartial<HostBrowserInstallShape>({
    installed: Effect.succeed(Option.some(EXECUTABLE)),
    executable: () => Effect.succeed(EXECUTABLE),
  })
}

function headlessBrowser(
  input: {
    readonly install?: HostBrowserInstallShape
    readonly canLaunch?: Effect.Effect<void, Error>
    readonly idleCloseMs?: number
  } = {},
) {
  const browsers: FakeBrowser[] = []
  const made = makeHeadlessBrowserPreviewAutomationService({
    install: input.install ?? installedBrowser(),
    settings,
    canLaunch: input.canLaunch ?? Effect.void,
    ...(input.idleCloseMs === undefined ? {} : { idleCloseMs: input.idleCloseMs }),
    launch: () =>
      Effect.sync(() => {
        const browser = new FakeBrowser()
        browsers.push(browser)
        return fromAny<Browser, FakeBrowser>(browser)
      }),
  })
  return { ...made, browsers }
}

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
