import { EventEmitter } from 'node:events'
import { fromPartial } from '@total-typescript/shoehorn'
import type { Debugger, WebContents } from 'electron'
import { vi } from 'vitest'
import type { CdpCommandParams } from '../browser-preview-cdp-input-params'
import { answerBrowserPreviewPageFunctionCommand } from './browser-preview-page-function-test-harness'

/** What every page function call answers in the fixture page. */
export const FIXTURE_PAGE_FUNCTION_RESULT = 42

export function createBrowserPreviewAutomationPageFixture(
  options: { readonly attached?: boolean; readonly devToolsOpen?: boolean } = {},
) {
  const contentsEvents = new EventEmitter()
  const debuggerEvents = new EventEmitter()
  let attached = options.attached ?? false
  let devToolsOpen = options.devToolsOpen ?? false
  let destroyed = false
  const sendCommand = vi.fn(async (method: string, params?: CdpCommandParams) => {
    const response: unknown =
      answerBrowserPreviewPageFunctionCommand(method, params, () => FIXTURE_PAGE_FUNCTION_RESULT) ??
      {}
    return response
  })
  const browserDebugger = fromPartial<Debugger>({
    on: debuggerEvents.on.bind(debuggerEvents),
    removeListener: debuggerEvents.removeListener.bind(debuggerEvents),
    attach: vi.fn(() => {
      attached = true
    }),
    detach: vi.fn(() => {
      attached = false
    }),
    isAttached: () => attached,
    sendCommand,
  })
  const contents = fromPartial<WebContents>({
    id: 1,
    debugger: browserDebugger,
    isDevToolsOpened: () => devToolsOpen,
    getBackgroundThrottling: () => true,
    isDestroyed: () => destroyed,
    on: contentsEvents.on.bind(contentsEvents),
    once: contentsEvents.once.bind(contentsEvents),
    removeListener: contentsEvents.removeListener.bind(contentsEvents),
    setBackgroundThrottling: vi.fn(),
  })
  return {
    page: { tabId: 'tab-1', contents },
    browserDebugger,
    contentsEvents,
    debuggerEvents,
    sendCommand,
    destroy() {
      destroyed = true
      contentsEvents.emit('destroyed')
    },
    openDevTools() {
      devToolsOpen = true
    },
    setDebuggerAttached(value: boolean) {
      attached = value
    },
  }
}
