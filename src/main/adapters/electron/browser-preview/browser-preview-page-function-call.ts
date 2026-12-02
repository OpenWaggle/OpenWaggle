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
const remoteObjectResponseSchema = Schema.Struct({
  result: Schema.Struct({ objectId: Schema.String }),
})

function decodeCdpResponse<A, I>(schema: Schema.Codec<A, I>, value: unknown, method: string) {
  const decoded = safeDecodeUnknown(schema, value)
  if (!decoded.success) throw new Error(`Chromium returned a malformed ${method} response.`)
  return decoded.data
}

/**
 * Runs `run` with the page's main-world document as a CDP object, the target `Runtime.callFunctionOn`
 * needs, and releases every object the calls create in `objectGroup` afterwards.
 */
async function withBrowserPreviewDocument<A>(
  send: CdpSend,
  run: (documentObjectId: string, objectGroup: string) => Promise<A>,
) {
  const objectGroup = `openwaggle-page-call-${randomUUID()}`
  const { root } = decodeCdpResponse(
    documentResponseSchema,
    await send('DOM.getDocument', { depth: 0 }),
    'DOM.getDocument',
  )
  const { object } = decodeCdpResponse(
    resolvedNodeResponseSchema,
    await send('DOM.resolveNode', { nodeId: root.nodeId, objectGroup }),
    'DOM.resolveNode',
  )
  try {
    return await run(object.objectId, objectGroup)
  } finally {
    await send('Runtime.releaseObjectGroup', { objectGroup }).catch(() => undefined)
  }
}

function callFunctionOnParams(
  documentObjectId: string,
  objectGroup: string,
  functionDeclaration: string,
  args: readonly BrowserPreviewPageCallArgument[],
  returnByValue: boolean,
) {
  return {
    objectId: documentObjectId,
    objectGroup,
    functionDeclaration,
    arguments: args,
    awaitPromise: true,
    returnByValue,
    userGesture: true,
  }
}

/**
 * Runs a typed page function in the page's main world and returns its JSON result. Chromium gets
 * the function's own text and its arguments as JSON data, never source with values written in; the
 * function must be self-contained (`browser-preview-automation-page-functions.ts`).
 */
export function callBrowserPreviewPageFunction<Args extends readonly unknown[]>(
  send: CdpSend,
  pageFunction: (...args: Args) => unknown,
  ...args: Args
) {
  return withBrowserPreviewDocument(send, async (documentObjectId, objectGroup) =>
    browserPreviewCdpEvaluationValue(
      await send(
        'Runtime.callFunctionOn',
        callFunctionOnParams(
          documentObjectId,
          objectGroup,
          pageFunction.toString(),
          args.map((value) => ({ value })),
          true,
        ),
      ),
    ),
  )
}

/**
 * Runs a dependency's own page script (`functionDeclaration`), keeps the object it returns, then
 * runs `pageFunction` with that object and `args` as data. Only Playwright's InjectedScript uses
 * it (`browser-preview-playwright-runtime.ts`).
 */
export function callBrowserPreviewPageFunctionWithScriptResult<Args extends readonly unknown[]>(
  send: CdpSend,
  functionDeclaration: string,
  pageFunction: (scriptResult: never, ...args: Args) => unknown,
  ...args: Args
) {
  return withBrowserPreviewDocument(send, async (documentObjectId, objectGroup) => {
    const scriptResult = await send(
      'Runtime.callFunctionOn',
      callFunctionOnParams(documentObjectId, objectGroup, functionDeclaration, [], false),
    )
    browserPreviewCdpEvaluationValue(scriptResult)
    const { result } = decodeCdpResponse(
      remoteObjectResponseSchema,
      scriptResult,
      'Runtime.callFunctionOn',
    )
    return browserPreviewCdpEvaluationValue(
      await send(
        'Runtime.callFunctionOn',
        callFunctionOnParams(
          documentObjectId,
          objectGroup,
          pageFunction.toString(),
          [{ objectId: result.objectId }, ...args.map((value) => ({ value }))],
          true,
        ),
      ),
    )
  })
}
