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
      desktop: desktop.shape,
      headless: Effect.succeed(headless.shape),
    })

    const snapshot = service.snapshot(scope, {})
    attached = true
    await Effect.runPromise(snapshot)
    expect(desktop.calls).toEqual(['snapshot'])
    expect(headless.calls).toEqual([])
  })
})
