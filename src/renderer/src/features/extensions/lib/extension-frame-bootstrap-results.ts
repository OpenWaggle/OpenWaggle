import { matchBy } from '@openwaggle/ts-match'
import { OPENWAGGLE_EXTENSION_BROKER } from '@shared/constants/extension-broker'
import type {
  OpenWaggleExtensionSyntaxHighlightInput,
  OpenWaggleExtensionSyntaxHighlightResult,
} from '@shared/extension-sdk'
import { createPlainExtensionSyntaxResult } from '@shared/extension-sdk'
import type { ExtensionInvokeResult } from '@shared/types/extension-broker'
import { createRendererLogger } from '@/shared/lib/logger'
import type { ExtensionFrameParentMessage } from './extension-frame-bootstrap-validation'

const logger = createRendererLogger('extension-frame')

export interface PendingFrameSyntaxHighlight {
  readonly input: OpenWaggleExtensionSyntaxHighlightInput
  readonly resolve: (result: OpenWaggleExtensionSyntaxHighlightResult) => void
  readonly removeAbortListener: () => void
}

/** The frame's calls that wait on a result from the parent window, by request id. */
export interface PendingFrameCalls {
  readonly invocations: Map<string, (result: ExtensionInvokeResult) => void>
  readonly syntaxHighlights: Map<string, PendingFrameSyntaxHighlight>
  readonly folderChoices: Map<string, (result: { readonly path: string } | null) => void>
}

type FrameResultMessage = Extract<
  ExtensionFrameParentMessage,
  {
    readonly type:
      | 'invoke-result'
      | 'syntax-highlight-result'
      | 'choose-folder-result'
      | 'invalid-result'
  }
>

function settleInvocation(
  pending: PendingFrameCalls,
  requestId: string,
  result: ExtensionInvokeResult,
) {
  const resolve = pending.invocations.get(requestId)
  if (!resolve) return
  pending.invocations.delete(requestId)
  resolve(result)
}

/** Settles a pending `chooseFolder`; a result that failed its decode settles it as a cancel. */
function settleFolderChoice(
  pending: PendingFrameCalls,
  requestId: string,
  result: { readonly path: string } | null,
) {
  const resolve = pending.folderChoices.get(requestId)
  if (!resolve) return
  pending.folderChoices.delete(requestId)
  resolve(result)
}

function settleSyntaxHighlight(
  pending: PendingFrameCalls,
  requestId: string,
  result: (
    input: OpenWaggleExtensionSyntaxHighlightInput,
  ) => OpenWaggleExtensionSyntaxHighlightResult,
) {
  const call = pending.syntaxHighlights.get(requestId)
  if (!call) return
  pending.syntaxHighlights.delete(requestId)
  call.removeAbortListener()
  call.resolve(result(call.input))
}

function settleInvalidResult(
  pending: PendingFrameCalls,
  message: Extract<FrameResultMessage, { readonly type: 'invalid-result' }>,
) {
  logger.warn('Extension frame received a result it cannot decode', {
    resultType: message.resultType,
    requestId: message.requestId,
    issuePaths: message.issuePaths,
  })
  if (message.resultType === 'invoke-result') {
    settleInvocation(pending, message.requestId, {
      ok: false,
      error: {
        code: OPENWAGGLE_EXTENSION_BROKER.FAILURE_CODE.TRANSPORT_FAILED,
        message: 'The host sent an invalid extension capability result.',
        ...(message.issuePaths.length === 0 ? {} : { issues: message.issuePaths }),
      },
    })
    return
  }
  if (message.resultType === 'choose-folder-result') {
    settleFolderChoice(pending, message.requestId, null)
    return
  }
  settleSyntaxHighlight(pending, message.requestId, (input) =>
    createPlainExtensionSyntaxResult({
      ...input,
      diagnostic: 'The host sent an invalid syntax highlight result.',
    }),
  )
}

/** Settle the pending call a result message names; a result that failed its decode settles too. */
export function settleFrameResult(pending: PendingFrameCalls, message: FrameResultMessage) {
  matchBy(message, 'type')
    .with('invoke-result', (result) => settleInvocation(pending, result.requestId, result.result))
    .with('syntax-highlight-result', (result) =>
      settleSyntaxHighlight(pending, result.requestId, () => result.result),
    )
    .with('choose-folder-result', (result) =>
      settleFolderChoice(pending, result.requestId, result.result),
    )
    .with('invalid-result', (result) => settleInvalidResult(pending, result))
    .exhaustive()
}
