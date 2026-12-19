import { EventEmitter } from 'node:events'
import { SessionId } from '@shared/types/brand'
import { DEFAULT_SETTINGS } from '@shared/types/settings'
import { fromAny, fromPartial } from '@total-typescript/shoehorn'
import { Effect } from 'effect'
import * as Option from 'effect/Option'
import type { Browser } from 'playwright-core'
import type { SettingsServiceShape } from '../../../services/settings-service'
import { makeHeadlessBrowserPreviewAutomationService } from '../headless-browser-preview-automation-service'
import type { HostBrowserInstallShape } from '../host-browser-install'

/** Resolves on a later turn of the event loop, as Playwright's calls to the browser do. */
function later<A>(value: A) {
  return new Promise<A>((resolve) => {
    setTimeout(() => resolve(value), 5)
  })
}

/** A page as the pool and its tabs use it: events, an address, and nothing rendered. */
export class FakePage extends EventEmitter {
  address = 'about:blank'
  closed = false
  url() {
    return this.address
  }
  isClosed() {
    return this.closed
  }
  title() {
    return Promise.resolve('')
  }
  goto(url: string) {
    this.address = url
    return Promise.resolve(null)
  }
  close() {
    this.closed = true
    this.emit('close', this)
    return Promise.resolve()
  }
}

/** A CDP session that answers `Runtime.enable` and nothing else. */
class FakeCdpSession {
  send() {
    return Promise.resolve({})
  }
}

/** Emits `page` before `newPage` resolves, as Playwright's context does. */
export class FakeContext extends EventEmitter {
  readonly pages: FakePage[] = []
  cdpSessions = 0
  closed = false
  newPage() {
    const page = new FakePage()
    this.pages.push(page)
    this.emit('page', page)
    return Promise.resolve(page)
  }
  /** A page the site opened, such as a popup: the context announces it, nobody asked for it. */
  popup() {
    const page = new FakePage()
    this.pages.push(page)
    this.emit('page', page)
    return page
  }
  newCDPSession() {
    this.cdpSessions += 1
    return later(new FakeCdpSession())
  }
  close() {
    this.closed = true
    return Promise.resolve()
  }
}

export class FakeBrowser extends EventEmitter {
  connected = true
  closes = 0
  readonly contexts: FakeContext[] = []
  isConnected() {
    return this.connected
  }
  newContext() {
    const context = new FakeContext()
    this.contexts.push(context)
    return later(context)
  }
  close() {
    this.closes += 1
    this.connected = false
    return Promise.resolve()
  }
}

export const EXECUTABLE = { executablePath: '/host-browser/chrome-headless-shell', title: 'Chrome' }

const settings = fromPartial<SettingsServiceShape>({
  get: () => Effect.succeed({ ...DEFAULT_SETTINGS, enableAgentBrowserAccess: true }),
})
export const scope = { sessionId: SessionId('pool-one'), workingPath: '/work' }
export const otherScope = { sessionId: SessionId('pool-two'), workingPath: '/work' }

function installedBrowser() {
  return fromPartial<HostBrowserInstallShape>({
    installed: Effect.succeed(Option.some(EXECUTABLE)),
    executable: () => Effect.succeed(EXECUTABLE),
  })
}

/** The Host's headless browser service on fake browsers it launches. */
export function headlessBrowser(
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
