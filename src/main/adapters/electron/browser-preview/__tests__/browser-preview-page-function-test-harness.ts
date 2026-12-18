import { uncheckedFields } from '@shared/utils/object-shape'
import * as automationPageFunctions from '../../../browser-preview/browser-preview-automation-page-functions'
import * as playwrightPageFunctions from '../browser-preview-playwright-page-functions'
import type { CdpCommandParams } from '../browser-preview-cdp-input-params'

const pageFunctions = { ...automationPageFunctions, ...playwrightPageFunctions }
type PageFunction = (typeof pageFunctions)[keyof typeof pageFunctions]

interface PageFunctionCall {
  readonly functionDeclaration: string
  readonly arguments: readonly unknown[]
}

/** The object id the fake hands back for a dependency's page script (Playwright's exports). */
export const FAKE_PAGE_SCRIPT_RESULT_OBJECT_ID = 'fake-page-script-result'

function pageFunctionWithText(functionDeclaration: string) {
  const pageFunction: PageFunction | undefined = Object.values(pageFunctions).find(
    (value) => value.toString() === functionDeclaration,
  )
  return pageFunction ?? null
}

/**
 * Answers the CDP commands `callBrowserPreviewPageFunction` sends, as Chromium would: the page's
 * document, then each `Runtime.callFunctionOn`, matched to the page function whose text it carries
 * and answered by `answer` with that function and the call's arguments. Returns undefined for any other command.
 */
export function answerBrowserPreviewPageFunctionCommand(
  method: string,
  params: CdpCommandParams | undefined,
  answer: (pageFunction: PageFunction, args: readonly unknown[]) => unknown,
) {
  if (method === 'DOM.getDocument') return { root: { nodeId: 1 } }
  if (method === 'DOM.resolveNode') return { object: { objectId: 'document' } }
  if (method === 'Runtime.releaseObjectGroup') return {}
  if (method !== 'Runtime.callFunctionOn') return undefined
  const call = uncheckedFields<PageFunctionCall>(params)
  const declaration = typeof call.functionDeclaration === 'string' ? call.functionDeclaration : ''
  const callArguments: readonly unknown[] = Array.isArray(call.arguments) ? call.arguments : []
  const pageFunction = pageFunctionWithText(declaration)
  if (pageFunction === null) return { result: { objectId: FAKE_PAGE_SCRIPT_RESULT_OBJECT_ID } }
  const values = callArguments.map(
    (argument) => uncheckedFields<{ value: unknown }>(argument).value,
  )
  return { result: { value: answer(pageFunction, values) } }
}
