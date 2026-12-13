export class BrowserPreviewAutomationDocumentChangedError extends Error {
  constructor(options?: ErrorOptions) {
    super('Browser preview action was interrupted by page navigation.', options)
    this.name = 'BrowserPreviewAutomationDocumentChangedError'
  }
}

/**
 * What Chromium answers a command that names a node or execution context the page's previous
 * document owned: the document was replaced between the commands of one page call.
 */
const STALE_DOCUMENT_CDP_ERRORS = [
  'Could not find node with given id',
  'No node with given id found',
  'Cannot find context with specified id',
  'Execution context was destroyed',
]

function isStaleDocumentCdpError(error: unknown) {
  return (
    error instanceof Error &&
    STALE_DOCUMENT_CDP_ERRORS.some((message) => error.message.includes(message))
  )
}

/**
 * Runs a multi-command page call (`DOM.getDocument`, `DOM.resolveNode`, `Runtime.callFunctionOn`)
 * and reports a navigation that commits between its commands as a document change. The generation
 * moves on `did-start-navigation` and `Runtime.executionContextsCleared`, but Chromium can answer a
 * pending command with a stale-node or stale-context error before that event arrives, so those
 * errors count as a document change too. Any other failure is rethrown unchanged.
 */
export async function withBrowserPreviewDocumentChangeDetection<A>(
  documentGeneration: () => number,
  run: () => Promise<A>,
) {
  const startGeneration = documentGeneration()
  try {
    return await run()
  } catch (error) {
    if (error instanceof BrowserPreviewAutomationDocumentChangedError) throw error
    if (documentGeneration() !== startGeneration || isStaleDocumentCdpError(error)) {
      throw new BrowserPreviewAutomationDocumentChangedError({ cause: error })
    }
    throw error
  }
}
