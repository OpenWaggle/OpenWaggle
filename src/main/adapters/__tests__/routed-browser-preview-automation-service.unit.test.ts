import { SessionId } from '@shared/types/brand'
import type {
  BrowserPreviewAutomationSnapshot,
  BrowserPreviewAutomationStatus,
} from '@shared/types/browser-preview-automation'
import { fromPartial } from '@total-typescript/shoehorn'
import { Effect } from 'effect'
import { describe, expect, it } from 'vitest'
import type { BrowserPreviewAutomationServiceShape } from '../../ports/browser-preview-automation-service'
import { makeRoutedBrowserPreviewAutomationService } from '../routed-browser-preview-automation-service'

const scope = { sessionId: SessionId('session-one'), workingPath: '/repo' }

function status(url: string) {
  const value: BrowserPreviewAutomationStatus = {
    available: true,
    visible: false,
    tabId: url,
    url,
    title: url,
    loading: false,
    viewport: null,
    appearance: null,
  }
  return value
}

/** A browser that answers with its own name and records each operation it ran. */
function browser(name: string) {
  const calls: string[] = []
  const answer = <A>(operation: string, value: A) =>
    Effect.sync(() => {
      calls.push(operation)
      return value
    })
  const shape = fromPartial<BrowserPreviewAutomationServiceShape>({
    status: () => answer('status', status(name)),
    open: () => answer('open', status(name)),
    snapshot: () =>
      answer('snapshot', fromPartial<BrowserPreviewAutomationSnapshot>({ url: name })),
  })
  return { shape, calls }
}

describe('the Session Host browser for the agent tools', () => {
  it("uses the desktop app's browser while an app is connected, the headless one otherwise", async () => {
    let attached = true
    const desktop = browser('desktop')
    const headless = browser('headless')
    const service = makeRoutedBrowserPreviewAutomationService({
      desktopAttached: () => attached,
      desktopHasSession: () => Effect.succeed(true),
      desktop: desktop.shape,
      headless: Effect.succeed(headless.shape),
    })

    await expect(
      Effect.runPromise(service.open(scope, { url: 'http://x' })),
    ).resolves.toMatchObject({ url: 'desktop' })
    attached = false
    await expect(Effect.runPromise(service.status(scope, {}))).resolves.toMatchObject({
      url: 'headless',
    })
    expect(desktop.calls).toEqual(['open'])
    expect(headless.calls).toEqual(['status'])
  })

  it('decides when the operation runs, not when it was built', async () => {
    let attached = false
    const desktop = browser('desktop')
    const headless = browser('headless')
    const service = makeRoutedBrowserPreviewAutomationService({
      desktopAttached: () => attached,
      desktopHasSession: () => Effect.succeed(true),
      desktop: desktop.shape,
      headless: Effect.succeed(headless.shape),
    })

    const snapshot = service.snapshot(scope, {})
    attached = true
    await Effect.runPromise(snapshot)
    expect(desktop.calls).toEqual(['snapshot'])
    expect(headless.calls).toEqual([])
  })

  it('uses the headless browser for a Session the connected app has no window for', async () => {
    const desktop = browser('desktop')
    const headless = browser('headless')
    const asked: string[] = []
    const service = makeRoutedBrowserPreviewAutomationService({
      desktopAttached: () => true,
      desktopHasSession: (asking) =>
        Effect.sync(() => {
          asked.push(asking.sessionId)
          return asking.sessionId === scope.sessionId
        }),
      desktop: desktop.shape,
      headless: Effect.succeed(headless.shape),
    })
    const cliRun = { sessionId: SessionId('cli-run'), workingPath: '/repo' }

    await expect(
      Effect.runPromise(service.open(cliRun, { url: 'http://x' })),
    ).resolves.toMatchObject({ url: 'headless' })
    await expect(
      Effect.runPromise(service.open(scope, { url: 'http://x' })),
    ).resolves.toMatchObject({ url: 'desktop' })
    expect(asked).toEqual(['cli-run', 'session-one'])
    expect(headless.calls).toEqual(['open'])
    expect(desktop.calls).toEqual(['open'])
  })

  it('leaves the call with the app when asking it about the Session fails', async () => {
    const desktop = browser('desktop')
    const headless = browser('headless')
    const service = makeRoutedBrowserPreviewAutomationService({
      desktopAttached: () => true,
      desktopHasSession: () => Effect.fail(new Error('the bridge dropped')),
      desktop: desktop.shape,
      headless: Effect.succeed(headless.shape),
    })

    await Effect.runPromise(service.status(scope, {}))
    expect(desktop.calls).toEqual(['status'])
    expect(headless.calls).toEqual([])
  })

  it('does not ask the app about the Session while no app is connected', async () => {
    let asked = 0
    const headless = browser('headless')
    const service = makeRoutedBrowserPreviewAutomationService({
      desktopAttached: () => false,
      desktopHasSession: () => Effect.sync(() => ++asked > 0),
      desktop: browser('desktop').shape,
      headless: Effect.succeed(headless.shape),
    })

    await Effect.runPromise(service.status(scope, {}))
    expect(asked).toBe(0)
    expect(headless.calls).toEqual(['status'])
  })
})
