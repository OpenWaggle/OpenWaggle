import { randomUUID } from 'node:crypto'
import { Schema, safeDecodeUnknown } from '@shared/schema'
import { browserPreviewCdpEvaluationValue } from './browser-preview-automation-cdp-result'
import type { CdpCommandParams } from './browser-preview-cdp-input-params'

type CdpSend = (method: string, params?: CdpCommandParams) => Promise<unknown>

/** A `Runtime.callFunctionOn` argument: a JSON value, or an object the page already holds. */
export type BrowserPreviewPageCallArgument =
  | { readonly value: unknown }
  | { readonly objectId: string }

const documentResponseSchema = Schema.Struct({
  root: Schema.Struct({ nodeId: Schema.Number }),
})
const resolvedNodeResponseSchema = Schema.Struct({
  object: Schema.Struct({ objectId: Schema.String }),
})
/** Decodes a CDP response, refusing one that does not match `schema`. */
export function decodeBrowserPreviewCdpResponse<A, I>(
  schema: Schema.Codec<A, I>,
  value: unknown,
  method: string,
) {
  const decoded = safeDecodeUnknown(schema, value)
  if (!decoded.success) throw new Error(`Chromium returned a malformed ${method} response.`)
  return decoded.data
}

/** The page's main-world document as a CDP object, and the group its calls' objects belong to. */
export interface BrowserPreviewPageDocument {
  readonly objectId: string
  readonly objectGroup: string
}

/**
 * Runs `run` with the page's main-world document as a CDP object, the target `Runtime.callFunctionOn`
 * needs, and releases every object the calls create in its `objectGroup` afterwards.
 *
 * Calls on one CDP session must not overlap: `DOM.getDocument` discards every node id the DOM
 * agent handed out before, so a second call's `DOM.getDocument` makes the first call's
 * `DOM.resolveNode` fail with "No node with given id found", which
 * `withBrowserPreviewDocumentChangeDetection` reports as a navigation. The automation controller
 * runs one action at a time per tab (`session.tail` in `BrowserPreviewAutomationController.run`),
 * and every caller reaches this through that controller.
 */
export async function withBrowserPreviewDocument<A>(
  send: CdpSend,
  run: (document: BrowserPreviewPageDocument) => Promise<A>,
) {
  const objectGroup = `openwaggle-page-call-${randomUUID()}`
  const { root } = decodeBrowserPreviewCdpResponse(
    documentResponseSchema,
    await send('DOM.getDocument', { depth: 0 }),
    'DOM.getDocument',
  )
  const { object } = decodeBrowserPreviewCdpResponse(
    resolvedNodeResponseSchema,
    await send('DOM.resolveNode', { nodeId: root.nodeId, objectGroup }),
    'DOM.resolveNode',
  )
  try {
    return await run({ objectId: object.objectId, objectGroup })
  } finally {
    await send('Runtime.releaseObjectGroup', { objectGroup }).catch(() => undefined)
  }
}

/**
 * Calls a typed page function on `document` with `args` as CDP arguments (JSON values or objects
 * the page holds) and returns its JSON result. Chromium gets the function's own text, never source
 * with values written in; the function must be self-contained
 * (`browser-preview-automation-page-functions.ts`).
 */
export async function callBrowserPreviewPageFunctionOn(
  send: CdpSend,
  document: BrowserPreviewPageDocument,
  pageFunction: (...args: never) => unknown,
  args: readonly BrowserPreviewPageCallArgument[],
) {
  return browserPreviewCdpEvaluationValue(
    await send('Runtime.callFunctionOn', {
      objectId: document.objectId,
      objectGroup: document.objectGroup,
      functionDeclaration: pageFunction.toString(),
      arguments: args,
      awaitPromise: true,
      returnByValue: true,
      userGesture: true,
    }),
  )
}

/** Runs a typed page function in the page's main world with its arguments as JSON data. */
export function callBrowserPreviewPageFunction<Args extends readonly unknown[]>(
  send: CdpSend,
  pageFunction: (...args: Args) => unknown,
  ...args: Args
) {
  return withBrowserPreviewDocument(send, (document) =>
    callBrowserPreviewPageFunctionOn(
      send,
      document,
      pageFunction,
      args.map((value) => ({ value })),
    ),
  )
}
