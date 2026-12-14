import type {
  ExtensionAPI,
  ExtensionToolContext,
  ToolDefinition,
} from '@earendil-works/pi-coding-agent'
import { SessionId } from '@shared/types/brand'
import { fromPartial } from '@total-typescript/shoehorn'
import * as Effect from 'effect/Effect'
import { describe, expect, it, vi } from 'vitest'
import {
  BrowserPreviewAutomationNotices,
  type BrowserPreviewAutomationServiceShape,
} from '../../../ports/browser-preview-automation-service'
import { createBrowserPreviewAutomationExtension } from '../browser-preview-automation-extension'

const status = {
  available: true,
  visible: false,
  tabId: 'headless-1',
  url: 'http://localhost:5173/',
  title: 'Application',
  loading: false,
  viewport: { mode: 'fill' as const },
  appearance: 'system' as const,
}

/** A browser that, like the Host's first download, says what it waits for before it answers. */
const service = fromPartial<BrowserPreviewAutomationServiceShape>({
  open: () =>
    Effect.gen(function* () {
      const notices = yield* Effect.serviceOption(BrowserPreviewAutomationNotices)
      if (notices._tag === 'Some') notices.value.notify('Downloading the browser, once.')
      return status
    }),
})

async function openTool() {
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
  const tool = tools.get('preview_open')
  if (!tool) throw new Error('preview_open was not registered')
  return tool
}

describe('browser preview notices', () => {
  it("shows what preview_open waits for in the tool's row while it runs", async () => {
    const update = vi.fn()
    const result = await (
      await openTool()
    ).execute(
      'open-1',
      { url: 'http://localhost:5173/' },
      undefined,
      update,
      fromPartial<ExtensionToolContext>({ hasUI: true, ui: { confirm: async () => true } }),
    )

    expect(update).toHaveBeenCalledWith({
      content: [{ type: 'text', text: 'Downloading the browser, once.' }],
      details: { kind: 'browser-preview', operation: 'open browser preview', result: null },
    })
    expect(result.content[0]).toMatchObject({ text: expect.stringContaining('headless-1') })
  })
})
