import type {
  ExtensionAPI,
  ExtensionToolContext,
  ToolDefinition,
} from '@earendil-works/pi-coding-agent'
import { SessionId } from '@shared/types/brand'
import { BROWSER_PREVIEW_ACTION_STOPPED } from '@shared/types/browser-preview-automation'
import { fromPartial } from '@total-typescript/shoehorn'
import * as Effect from 'effect/Effect'
import { describe, expect, it, vi } from 'vitest'
import type { BrowserPreviewAutomationServiceShape } from '../../../ports/browser-preview-automation-service'
import { createBrowserPreviewAutomationExtension } from '../browser-preview-automation-extension'
import { runBrowserPreviewEffect } from '../browser-preview-automation-tool-support'

/** A browser whose click and type never finish, as on an element that never shows. */
const started = vi.fn()
const service = fromPartial<BrowserPreviewAutomationServiceShape>({
  click: () => Effect.sync(started).pipe(Effect.andThen(Effect.never)),
  type: () => Effect.sync(started).pipe(Effect.andThen(Effect.never)),
})

async function previewTool(name: string) {
  const tools = new Map<string, ToolDefinition>()
  await createBrowserPreviewAutomationExtension({
    scope: { sessionId: SessionId('session-1'), workingPath: '/project' },
    service,
    resolveAuthorizationMode: async () => 'ask-for-approval',
  })(
    fromPartial<ExtensionAPI>({
      registerTool: (tool: ToolDefinition) => tools.set(tool.name, tool),
      on: () => undefined,
    }),
  )
  const tool = tools.get(name)
  if (!tool) throw new Error(`${name} was not registered`)
  return tool
}

/*
 * Hidden QA of 9ddefdc50: a click or type stopped by Stop or Ctrl-C read in the transcript as
 * "Error: All fibers interrupted without error", while its action timeline said it was stopped.
 */
describe('a browser action that Stop ends', () => {
  it.each([
    ['preview_click', { selector: '#late' }],
    ['preview_type', { selector: '#late', text: 'never' }],
  ])('%s fails with the words of its action timeline', async (name, params) => {
    started.mockClear()
    const stop = new AbortController()
    const running = (await previewTool(name)).execute(
      'call-1',
      params,
      stop.signal,
      undefined,
      fromPartial<ExtensionToolContext>({ hasUI: true, ui: { confirm: async () => true } }),
    )
    await vi.waitFor(() => expect(started).toHaveBeenCalledOnce())

    stop.abort()

    await expect(running).rejects.toThrow(BROWSER_PREVIEW_ACTION_STOPPED)
  })
})

/** An operation that keeps going past Stop, then fails with `failure`: Stop cannot cut it short. */
function failingAfterStop(stop: AbortController, failure: Error) {
  const stopped = new Promise<void>((resolve) => {
    stop.signal.addEventListener('abort', () => resolve(), { once: true })
  })
  return Effect.uninterruptible(
    Effect.promise(async () => stopped).pipe(Effect.andThen(Effect.fail(failure))),
  )
}

/*
 * Review 3 of #663 (P2): every failure of an operation whose signal had aborted read as stopped,
 * so an error of its own that came after Stop lost its message.
 */
describe('a browser operation that fails after Stop', () => {
  it('keeps its own error when it failed for a reason of its own', async () => {
    const stop = new AbortController()
    const crashed = new Error('The page crashed.')
    const running = runBrowserPreviewEffect(failingAfterStop(stop, crashed), stop.signal)

    stop.abort()

    await expect(running).rejects.toBe(crashed)
  })

  it('reads as stopped when it failed because it was aborted', async () => {
    const stop = new AbortController()
    const aborted = Object.assign(new Error('This operation was aborted'), { name: 'AbortError' })
    const running = runBrowserPreviewEffect(failingAfterStop(stop, aborted), stop.signal)

    stop.abort()

    await expect(running).rejects.toThrow(BROWSER_PREVIEW_ACTION_STOPPED)
  })
})
