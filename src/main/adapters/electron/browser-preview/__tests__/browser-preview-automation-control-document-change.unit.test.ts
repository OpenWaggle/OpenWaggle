import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { CdpCommandParams } from '../browser-preview-cdp-input-params'
import {
  createBrowserPreviewAutomationPageFixture as createPage,
  FIXTURE_PAGE_FUNCTION_RESULT,
} from './browser-preview-automation-control-test-harness'
import { answerBrowserPreviewPageFunctionCommand } from './browser-preview-page-function-test-harness'

vi.mock('electron', () => ({ webContents: { getFocusedWebContents: vi.fn() } }))

const { BrowserPreviewAutomationController } = await import('../browser-preview-automation-control')
const { BrowserPreviewAutomationDocumentChangedError } =
  await import('../browser-preview-automation-document-change')
const { waitForBrowserPreviewPage } = await import('../browser-preview-automation-page-actions')
const { browserPreviewPageViewport, browserPreviewPageWaitMatch } =
  await import('../browser-preview-automation-page-functions')

type Fixture = ReturnType<typeof createPage>

/** Makes `failingMethod` run `beforeFailing` (a navigation, say), then reject with `error`. */
function failCommand(
  fixture: Fixture,
  failingMethod: string,
  error: Error,
  beforeFailing: () => void = () => undefined,
) {
  fixture.sendCommand.mockImplementation(async (method: string, params?: CdpCommandParams) => {
    if (method === failingMethod) {
      beforeFailing()
      throw error
    }
    return (
      answerBrowserPreviewPageFunctionCommand(method, params, () => FIXTURE_PAGE_FUNCTION_RESULT) ??
      {}
    )
  })
}

function navigate(fixture: Fixture) {
  fixture.contentsEvents.emit('did-start-navigation', {}, 'https://example.com/next', false, true)
}

describe('browser preview automation controller page calls across a navigation', () => {
  let controller: InstanceType<typeof BrowserPreviewAutomationController>

  beforeEach(() => {
    controller = new BrowserPreviewAutomationController()
  })

  function callPageFunction(fixture: Fixture) {
    return controller.run(
      fixture.page,
      'wait-for',
      (context) => context.callPageFunction(browserPreviewPageViewport),
      { allowDocumentChanges: true },
    )
  }

  it('reports a document change when a command fails after the document was replaced', async () => {
    const fixture = createPage()
    failCommand(fixture, 'DOM.resolveNode', new Error('Protocol error'), () => navigate(fixture))

    await expect(callPageFunction(fixture)).rejects.toBeInstanceOf(
      BrowserPreviewAutomationDocumentChangedError,
    )
  })

  it.each([
    'Could not find node with given id',
    'Cannot find context with specified id',
    'Execution context was destroyed.',
  ])('reports "%s" as a document change before the navigation event arrives', async (message) => {
    const fixture = createPage()
    failCommand(fixture, 'Runtime.callFunctionOn', new Error(message))

    await expect(callPageFunction(fixture)).rejects.toBeInstanceOf(
      BrowserPreviewAutomationDocumentChangedError,
    )
  })

  it('rethrows any other failure while the document is unchanged', async () => {
    const fixture = createPage()
    const failure = new Error('Protocol error')
    failCommand(fixture, 'Runtime.callFunctionOn', failure)

    await expect(callPageFunction(fixture)).rejects.toBe(failure)
  })

  it('reports a document change when Playwright installation races a navigation', async () => {
    const fixture = createPage()
    failCommand(fixture, 'DOM.getDocument', new Error('Protocol error'), () => navigate(fixture))

    await expect(
      controller.run(fixture.page, 'wait-for', (context) => context.ensurePlaywright(), {
        allowDocumentChanges: true,
      }),
    ).rejects.toBeInstanceOf(BrowserPreviewAutomationDocumentChangedError)
  })

  it('rethrows a Playwright installation failure while the document is unchanged', async () => {
    const fixture = createPage()
    const failure = new Error('Protocol error')
    failCommand(fixture, 'DOM.getDocument', failure)

    await expect(
      controller.run(fixture.page, 'wait-for', (context) => context.ensurePlaywright(), {
        allowDocumentChanges: true,
      }),
    ).rejects.toBe(failure)
  })
  it('keeps waiting when a navigation commits between the commands of one condition check', async () => {
    const fixture = createPage()
    let resolveNodeCalls = 0
    fixture.sendCommand.mockImplementation(async (method: string, params?: CdpCommandParams) => {
      if (method === 'DOM.resolveNode') {
        resolveNodeCalls += 1
        if (resolveNodeCalls === 1) {
          navigate(fixture)
          throw new Error('Could not find node with given id')
        }
      }
      return (
        answerBrowserPreviewPageFunctionCommand(method, params, (pageFunction) =>
          pageFunction === browserPreviewPageWaitMatch ? { kind: 'match', matched: true } : null,
        ) ?? {}
      )
    })

    await expect(
      waitForBrowserPreviewPage(controller, fixture.page, { text: 'ready', timeoutMs: 1_000 }),
    ).resolves.toBeUndefined()
    expect(resolveNodeCalls).toBe(2)
  })
})
