import { describe, expect, it, vi } from 'vitest'
import type { CdpCommandParams } from '../browser-preview-cdp-input-params'
import { createBrowserPreviewAutomationPageFixture as createPage } from './browser-preview-automation-control-test-harness'
import { answerBrowserPreviewPageFunctionCommand } from './browser-preview-page-function-test-harness'

vi.mock('electron', () => ({ webContents: { getFocusedWebContents: vi.fn() } }))

const { BrowserPreviewAutomationController } = await import('../browser-preview-automation-control')
const { BrowserPreviewAutomationDocumentChangedError } =
  await import('../../../browser-preview/browser-preview-automation-document-change')
const {
  clickBrowserPreviewPage,
  scrollBrowserPreviewPage,
  typeIntoBrowserPreviewPage,
  waitForBrowserPreviewPage,
} = await import('../browser-preview-automation-page-actions')
const { browserPreviewPageWaitMatch } =
  await import('../../../browser-preview/browser-preview-automation-page-functions')
const { browserPreviewPlaywrightInstalledInPage, installBrowserPreviewPlaywrightInjectedScript } =
  await import('../browser-preview-playwright-page-functions')

type Fixture = ReturnType<typeof createPage>
type PageFunctionAnswer = Parameters<typeof answerBrowserPreviewPageFunctionCommand>[2]
type PageFunction = Parameters<PageFunctionAnswer>[0]

const LOCATOR = 'role=button[name="Ready"]'

interface PageState {
  runtimeInstalled: boolean
  installs: number
}

/**
 * A page whose document holds Playwright's InjectedScript once it is installed, until a
 * navigation replaces it. `answer` gets every other page function and the page's state.
 */
function locatorPage(
  fixture: Fixture,
  answer: (pageFunction: PageFunction, page: PageState) => unknown,
  onCommand: (method: string, page: PageState) => void = () => undefined,
) {
  const state: PageState = { runtimeInstalled: false, installs: 0 }
  fixture.sendCommand.mockImplementation(async (method: string, params?: CdpCommandParams) => {
    onCommand(method, state)
    return (
      answerBrowserPreviewPageFunctionCommand(method, params, (pageFunction) => {
        if (pageFunction === browserPreviewPlaywrightInstalledInPage) return state.runtimeInstalled
        if (pageFunction === installBrowserPreviewPlaywrightInjectedScript) {
          state.installs += 1
          state.runtimeInstalled = true
          return true
        }
        return answer(pageFunction, state)
      }) ?? {}
    )
  })
  return state
}

function navigate(fixture: Fixture) {
  fixture.contentsEvents.emit('did-start-navigation', {}, 'https://example.com/next', false, true)
}

describe('browser preview locator actions in a document without the Playwright runtime', () => {
  it('reinstalls the runtime when a wait call finds it missing, then keeps waiting', async () => {
    const fixture = createPage()
    let waitChecks = 0
    const page = locatorPage(fixture, (pageFunction, current) => {
      if (pageFunction !== browserPreviewPageWaitMatch) return null
      waitChecks += 1
      // The first call lands in a document a navigation replaced before its event arrived.
      if (waitChecks === 1) {
        current.runtimeInstalled = false
        return { kind: 'runtime-missing' }
      }
      return { kind: 'match', matched: current.runtimeInstalled }
    })

    await expect(
      waitForBrowserPreviewPage(new BrowserPreviewAutomationController(), fixture.page, {
        locator: LOCATOR,
        timeoutMs: 1_000,
      }),
    ).resolves.toBeUndefined()

    expect(waitChecks).toBe(2)
    expect(page.installs).toBe(2)
  })

  it('installs again when a navigation commits while the install finishes', async () => {
    const fixture = createPage()
    let navigated = false
    const page = locatorPage(
      fixture,
      (pageFunction, current) =>
        pageFunction === browserPreviewPageWaitMatch
          ? { kind: 'match', matched: current.runtimeInstalled }
          : null,
      (method, current) => {
        // The install's object group release is its last command; the navigation commits then,
        // and the generation moves only after ensurePlaywright has read the runtime in place.
        if (method !== 'Runtime.releaseObjectGroup' || current.installs !== 1 || navigated) return
        navigated = true
        current.runtimeInstalled = false
        navigate(fixture)
      },
    )
    // The new document has no runtime yet: without another install no wait call matches.
    await expect(
      waitForBrowserPreviewPage(new BrowserPreviewAutomationController(), fixture.page, {
        locator: LOCATOR,
        timeoutMs: 1_000,
      }),
    ).resolves.toBeUndefined()

    expect(navigated).toBe(true)
    expect(page.installs).toBe(2)
  })

  it.each([
    [
      'click',
      (controller: InstanceType<typeof BrowserPreviewAutomationController>, fixture: Fixture) =>
        clickBrowserPreviewPage(controller, fixture.page, { locator: LOCATOR, timeoutMs: 1_000 }),
    ],
    [
      'type',
      (controller: InstanceType<typeof BrowserPreviewAutomationController>, fixture: Fixture) =>
        typeIntoBrowserPreviewPage(controller, fixture.page, {
          locator: LOCATOR,
          text: 'ready',
          timeoutMs: 1_000,
        }),
    ],
    [
      'scroll',
      (controller: InstanceType<typeof BrowserPreviewAutomationController>, fixture: Fixture) =>
        scrollBrowserPreviewPage(controller, fixture.page, { locator: LOCATOR, deltaY: 10 }),
    ],
  ])('reports a missing runtime during %s as a document change', async (_name, act) => {
    const fixture = createPage()
    locatorPage(fixture, () => ({ kind: 'runtime-missing' }))

    await expect(act(new BrowserPreviewAutomationController(), fixture)).rejects.toBeInstanceOf(
      BrowserPreviewAutomationDocumentChangedError,
    )
  })
})
