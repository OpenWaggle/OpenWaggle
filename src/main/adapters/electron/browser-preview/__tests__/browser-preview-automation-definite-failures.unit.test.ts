import { describe, expect, it, vi } from 'vitest'
import { BrowserPreviewActionNotPerformedError } from '../../../../ports/browser-preview-automation-service'
import type { CdpCommandParams } from '../browser-preview-cdp-input-params'
import { createBrowserPreviewAutomationPageFixture } from './browser-preview-automation-control-test-harness'
import { answerBrowserPreviewPageFunctionCommand } from './browser-preview-page-function-test-harness'

vi.mock('electron', () => ({ webContents: { getFocusedWebContents: vi.fn() } }))

const { BrowserPreviewAutomationController } = await import('../browser-preview-automation-control')
const { clickBrowserPreviewPage, evaluateBrowserPreviewPage } =
  await import('../browser-preview-automation-page-actions')
const { browserPreviewPageClickPoint } =
  await import('../../../browser-preview/browser-preview-automation-page-functions')
const { browserPreviewPlaywrightInstalledInPage } =
  await import('../browser-preview-playwright-page-functions')

type PageFunctionAnswer = Parameters<typeof answerBrowserPreviewPageFunctionCommand>[2]

function createPage(
  answer: PageFunctionAnswer,
  other: (method: string, params?: CdpCommandParams) => unknown = () => ({}),
) {
  const fixture = createBrowserPreviewAutomationPageFixture()
  fixture.sendCommand.mockImplementation(
    async (method: string, params?: CdpCommandParams) =>
      answerBrowserPreviewPageFunctionCommand(method, params, answer) ?? other(method, params),
  )
  return fixture
}

function sentMethods(sendCommand: { readonly mock: { readonly calls: readonly unknown[][] } }) {
  return sendCommand.mock.calls.map(([method]) => method)
}

// #581: each of these failed before its first effect, so it fails definitely with its reason
// instead of "could not be confirmed after dispatch" (the concern behind QA finding P1-4).
describe('browser preview actions that fail before acting', () => {
  it('fails an evaluation that does not parse without running any of it', async () => {
    const { page, sendCommand } = createPage(
      () => null,
      (method) =>
        method === 'Runtime.compileScript'
          ? {
              exceptionDetails: {
                text: 'Uncaught',
                exception: { description: "SyntaxError: Unexpected identifier 'is'" },
              },
            }
          : {},
    )

    const evaluation = evaluateBrowserPreviewPage(new BrowserPreviewAutomationController(), page, {
      expression: 'this is not js',
    })

    await expect(evaluation).rejects.toBeInstanceOf(BrowserPreviewActionNotPerformedError)
    await expect(evaluation).rejects.toThrow(
      "Browser preview JavaScript did not parse, so none of it ran: SyntaxError: Unexpected identifier 'is'",
    )
    expect(sentMethods(sendCommand)).not.toContain('Runtime.evaluate')
  })

  it('keeps a script that throws once running uncertain, with its JavaScript error', async () => {
    const { page, sendCommand } = createPage(
      () => null,
      (method) =>
        method === 'Runtime.evaluate'
          ? {
              result: { type: 'object' },
              exceptionDetails: {
                text: 'Uncaught',
                exception: { description: 'Error: boom-test\n    at <anonymous>:1:22' },
              },
            }
          : {},
    )

    const evaluation = evaluateBrowserPreviewPage(new BrowserPreviewAutomationController(), page, {
      expression: "(() => { throw new Error('boom-test') })()",
    })

    await expect(evaluation).rejects.toThrow('Browser preview JavaScript threw: Error: boom-test')
    await expect(evaluation).rejects.not.toBeInstanceOf(BrowserPreviewActionNotPerformedError)
    expect(sentMethods(sendCommand)).toContain('Runtime.evaluate')
  })

  it('fails a click whose target never appears before its timeout, without any input', async () => {
    let polls = 0
    const { page, sendCommand } = createPage((pageFunction) => {
      if (pageFunction === browserPreviewPlaywrightInstalledInPage) return true
      if (pageFunction === browserPreviewPageClickPoint) polls += 1
      return { kind: 'not-found' }
    })

    const click = clickBrowserPreviewPage(new BrowserPreviewAutomationController(), page, {
      selector: '#does-not-exist-xyz',
      timeoutMs: 600,
    })

    await expect(click).rejects.toBeInstanceOf(BrowserPreviewActionNotPerformedError)
    await expect(click).rejects.toThrow(
      'Click target not found: no visible, enabled element matched "css=#does-not-exist-xyz" within 600 ms. Nothing was clicked.',
    )
    expect(polls).toBeGreaterThan(1)
    expect(sentMethods(sendCommand)).not.toContain('Input.dispatchMouseEvent')
  })

  it('keeps searching through most of a short click timeout before it reports not found', async () => {
    let polls = 0
    const { page } = createPage((pageFunction) => {
      if (pageFunction === browserPreviewPlaywrightInstalledInPage) return true
      if (pageFunction === browserPreviewPageClickPoint) polls += 1
      return { kind: 'not-found' }
    })

    // Fake timers: the search window must not depend on how fast a loaded machine polls.
    vi.useFakeTimers()
    try {
      const click = clickBrowserPreviewPage(new BrowserPreviewAutomationController(), page, {
        selector: '#does-not-exist-xyz',
        timeoutMs: 250,
      })
      const rejection = expect(click).rejects.toBeInstanceOf(BrowserPreviewActionNotPerformedError)

      await vi.advanceTimersByTimeAsync(250)

      await rejection
      expect(polls).toBeGreaterThan(1)
    } finally {
      vi.useRealTimers()
    }
  })

  it('fails a click whose search human input ended, without any input', async () => {
    let polls = 0
    const { page, sendCommand, contentsEvents } = createPage((pageFunction) => {
      if (pageFunction === browserPreviewPlaywrightInstalledInPage) return true
      if (pageFunction === browserPreviewPageClickPoint) {
        polls += 1
        // The human moves the mouse over the page after the first search found nothing.
        if (polls === 2) contentsEvents.emit('before-mouse-event', {}, {})
      }
      return { kind: 'not-found' }
    })

    const click = clickBrowserPreviewPage(new BrowserPreviewAutomationController(), page, {
      selector: '#does-not-exist-xyz',
      timeoutMs: 5_000,
    })

    await expect(click).rejects.toBeInstanceOf(BrowserPreviewActionNotPerformedError)
    await expect(click).rejects.toThrow('before human input or tab disposal ended the search')
    expect(sentMethods(sendCommand)).not.toContain('Input.dispatchMouseEvent')
  })

  it('keeps a click interrupted before its first search uncertain', async () => {
    const { page, contentsEvents } = createPage((pageFunction) => {
      if (pageFunction === browserPreviewPlaywrightInstalledInPage) {
        queueMicrotask(() => contentsEvents.emit('before-mouse-event', {}, {}))
        return true
      }
      return { kind: 'not-found' }
    })

    const click = clickBrowserPreviewPage(new BrowserPreviewAutomationController(), page, {
      selector: '#does-not-exist-xyz',
      timeoutMs: 5_000,
    })

    await expect(click).rejects.toThrow('interrupted by human input or tab disposal')
    await expect(click).rejects.not.toBeInstanceOf(BrowserPreviewActionNotPerformedError)
  })
})
