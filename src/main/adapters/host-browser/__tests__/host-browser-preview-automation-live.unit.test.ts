import * as NodeServices from '@effect/platform-node/NodeServices'
import { SessionId } from '@shared/types/brand'
import type { DesktopServiceCommand } from '@shared/types/desktop-service'
import { fromPartial } from '@total-typescript/shoehorn'
import { Effect } from 'effect'
import { describe, expect, it } from 'vitest'
import type { BrowserPreviewAutomationServiceShape } from '../../../ports/browser-preview-automation-service'
import {
  DesktopServiceBroker,
  type DesktopServiceBrokerShape,
} from '../../../ports/desktop-service-broker'
import { HostBrowserDirectory } from '../../../ports/host-browser-directory'
import { SettingsService, type SettingsServiceShape } from '../../../services/settings-service'
import type { HostBrowserApi } from '../host-browser-module'
import {
  makeHostBrowserPreviewAutomation,
  makeHostHeadlessBrowserService,
} from '../host-browser-preview-automation-live'
import { HostHeadlessBrowser } from '../../../ports/host-headless-browser'

const ROOT = '/state/host-browser'
const scope = { sessionId: SessionId('wiring'), workingPath: '/work' }
const HEADLESS_STATUS = {
  available: false,
  visible: false,
  tabId: null,
  url: null,
  title: null,
  loading: false,
  viewport: null,
  appearance: null,
}

/** The Host's browser tools over a fake broker and browser module, as the Host wires them. */
function wiring() {
  const roots: string[] = []
  const seen: {
    attached: boolean
    /** What the app answers to `inspectOwner`; undefined fails the question. */
    registered: boolean | undefined
    roots: string[]
    headlessCalls: number
    closes: number
  } = {
    attached: false,
    registered: undefined,
    roots,
    headlessCalls: 0,
    closes: 0,
  }
  const headless = fromPartial<BrowserPreviewAutomationServiceShape>({
    status: () =>
      Effect.sync(() => {
        seen.headlessCalls += 1
        return HEADLESS_STATUS
      }),
  })
  const api = fromPartial<HostBrowserApi>({
    makeHostHeadlessBrowser: (input: { readonly root: string }) =>
      Effect.sync(() => {
        seen.roots.push(input.root)
        return {
          service: headless,
          close: () => Effect.sync(() => void (seen.closes += 1)),
        }
      }),
  })
  const broker = fromPartial<DesktopServiceBrokerShape>({
    desktopAttached: () => seen.attached,
    execute: (command: DesktopServiceCommand) =>
      command.service === 'browser' &&
      command.operation === 'inspectOwner' &&
      seen.registered !== undefined
        ? Effect.succeed({
            service: 'browser' as const,
            operation: 'inspectOwner' as const,
            value: { registered: seen.registered, previews: 0 },
          })
        : Effect.fail(new Error('the desktop app answered')),
  })
  const program = <A, E>(
    use: (browser: BrowserPreviewAutomationServiceShape) => Effect.Effect<A, E>,
  ) =>
    Effect.scoped(
      Effect.flatMap(
        Effect.flatMap(
          makeHostHeadlessBrowserService(() => Promise.resolve(api)),
          (headless) =>
            makeHostBrowserPreviewAutomation().pipe(
              Effect.provideService(HostHeadlessBrowser, headless),
            ),
        ),
        use,
      ),
    ).pipe(
      Effect.provideService(DesktopServiceBroker, broker),
      Effect.provideService(HostBrowserDirectory, { root: () => ROOT }),
      Effect.provideService(SettingsService, fromPartial<SettingsServiceShape>({})),
      Effect.provide(NodeServices.layer),
    )
  return { seen, program }
}

describe("the Session Host's browser tools", () => {
  it('use the headless browser in the Host browser folder while no app is connected', async () => {
    const { seen, program } = wiring()

    const status = await Effect.runPromise(program((browser) => browser.status(scope, {})))

    expect(status).toEqual(HEADLESS_STATUS)
    expect(seen.roots).toEqual([ROOT])
    expect(seen.headlessCalls).toBe(1)
  })

  it("use the desktop app's browser while an app is connected, and load nothing else", async () => {
    const { seen, program } = wiring()
    seen.attached = true

    const error = await Effect.runPromise(
      program((browser) => Effect.flip(browser.status(scope, {}))),
    )

    expect(error.message).toBe('the desktop app answered')
    expect(seen.roots).toEqual([])
    expect(seen.headlessCalls).toBe(0)
  })

  it('use the headless browser for a Session the connected app has no window for', async () => {
    const { seen, program } = wiring()
    seen.attached = true
    seen.registered = false

    const status = await Effect.runPromise(program((browser) => browser.status(scope, {})))

    expect(status).toEqual(HEADLESS_STATUS)
    expect(seen.headlessCalls).toBe(1)
  })

  it("use the app's browser for a Session the connected app has a window for", async () => {
    const { seen, program } = wiring()
    seen.attached = true
    seen.registered = true

    const error = await Effect.runPromise(
      program((browser) => Effect.flip(browser.status(scope, {}))),
    )

    expect(error.message).toBe('the desktop app answered')
    expect(seen.headlessCalls).toBe(0)
  })

  it('close the headless browser with the Host', async () => {
    const { seen, program } = wiring()

    await Effect.runPromise(program((browser) => browser.status(scope, {})))

    expect(seen.closes).toBe(1)
  })
})
