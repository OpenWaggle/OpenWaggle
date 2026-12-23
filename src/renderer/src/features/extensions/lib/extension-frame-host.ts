import { OPENWAGGLE_EXTENSION_BROKER } from '@shared/constants/extension-broker'
import { EXTENSION_FRAME_MESSAGE_CHANNEL } from '@shared/constants/extension-frame'
import { createOpenWaggleExtensionSurfaceContext } from '@shared/extension-context'
import type { OpenWaggleExtensionSyntaxHighlightResult } from '@shared/extension-sdk'
import {
  Schema,
  type SchemaType,
  safeDecodeUnknown,
  SchemaCheck,
  unknownField,
} from '@shared/schema'
import { extensionInvokeScopeSchema } from '@shared/schemas/extension-broker'
import { extensionFrameConfigSchema } from '@shared/schemas/extension-frame'
import { extensionContributionIdSchema } from '@shared/schemas/extensions'
import { jsonValueSchema } from '@shared/schemas/validation'
import { MAX_SYNTAX_SOURCE_CODE_UNITS } from '@shared/syntax-highlighting-performance'
import type { ExtensionInvokeInput, ExtensionInvokeResult } from '@shared/types/extension-broker'
import type { ExtensionFrameConfig } from '@shared/types/extension-frame'
import type { ExtensionContributionRegistryEntry } from '@shared/types/extensions'
import type { JsonValue } from '@shared/types/json'
import { createRendererExtensionTheme } from './extension-theme-context'

export const EXTENSION_FEDERATED_MODULE_IFRAME_SANDBOX = 'allow-scripts'

const extensionFrameReadyMessageSchema = Schema.Struct({
  channel: Schema.Literal(EXTENSION_FRAME_MESSAGE_CHANNEL),
  frameId: Schema.String,
  type: Schema.Literal('ready'),
})
const extensionFrameMountedMessageSchema = Schema.Struct({
  channel: Schema.Literal(EXTENSION_FRAME_MESSAGE_CHANNEL),
  frameId: Schema.String,
  type: Schema.Literal('mounted'),
})
const extensionFrameErrorMessageSchema = Schema.Struct({
  channel: Schema.Literal(EXTENSION_FRAME_MESSAGE_CHANNEL),
  frameId: Schema.String,
  type: Schema.Literals(['error', 'cleanup-error']),
  message: Schema.String,
})
const extensionFrameInvokeMessageSchema = Schema.Struct({
  channel: Schema.Literal(EXTENSION_FRAME_MESSAGE_CHANNEL),
  frameId: Schema.String,
  type: Schema.Literal('invoke'),
  requestId: Schema.String,
  input: unknownField,
})
const extensionFrameOpenExternalMessageSchema = Schema.Struct({
  channel: Schema.Literal(EXTENSION_FRAME_MESSAGE_CHANNEL),
  frameId: Schema.String,
  type: Schema.Literal('open-external'),
  url: Schema.String,
})
const extensionFrameChooseFolderMessageSchema = Schema.Struct({
  channel: Schema.Literal(EXTENSION_FRAME_MESSAGE_CHANNEL),
  frameId: Schema.String,
  type: Schema.Literal('choose-folder'),
  requestId: Schema.String,
  // Decoded by the folder chooser, which answers an unreadable request with null.
  input: unknownField,
})
const extensionFrameResizeMessageSchema = Schema.Struct({
  channel: Schema.Literal(EXTENSION_FRAME_MESSAGE_CHANNEL),
  frameId: Schema.String,
  type: Schema.Literal('resize'),
  height: Schema.Number,
})
const extensionFrameSurfaceActionMessageSchema = Schema.Struct({
  channel: Schema.Literal(EXTENSION_FRAME_MESSAGE_CHANNEL),
  frameId: Schema.String,
  type: Schema.Literal('surface-action'),
  actionId: Schema.String,
  // explicit undefined: respondInteraction posts the extension's own value, which may be undefined
  payload: Schema.optional(jsonValueSchema),
})
const extensionFrameSyntaxHighlightMessageSchema = Schema.Struct({
  channel: Schema.Literal(EXTENSION_FRAME_MESSAGE_CHANNEL),
  frameId: Schema.String,
  type: Schema.Literal('syntax-highlight'),
  requestId: Schema.String,
  input: Schema.Struct({
    source: Schema.String.pipe(Schema.check(SchemaCheck.maxLength(MAX_SYNTAX_SOURCE_CODE_UNITS))),
    // explicit undefined: the extension builds this input, and the SDK type allows undefined keys
    language: Schema.optional(Schema.String),
    path: Schema.optional(Schema.String),
    priority: Schema.optional(Schema.Literals(['visible', 'near-viewport', 'background'])),
  }),
})
const extensionFrameSyntaxHighlightCancelMessageSchema = Schema.Struct({
  channel: Schema.Literal(EXTENSION_FRAME_MESSAGE_CHANNEL),
  frameId: Schema.String,
  type: Schema.Literal('syntax-highlight-cancel'),
  requestId: Schema.String,
})
const extensionFrameMessageSchema = Schema.Union([
  extensionFrameReadyMessageSchema,
  extensionFrameMountedMessageSchema,
  extensionFrameErrorMessageSchema,
  extensionFrameInvokeMessageSchema,
  extensionFrameOpenExternalMessageSchema,
  extensionFrameChooseFolderMessageSchema,
  extensionFrameResizeMessageSchema,
  extensionFrameSurfaceActionMessageSchema,
  extensionFrameSyntaxHighlightMessageSchema,
  extensionFrameSyntaxHighlightCancelMessageSchema,
])
const extensionMountInvokeInputSchema = Schema.Struct({
  capability: extensionContributionIdSchema,
  method: extensionContributionIdSchema,
  scope: extensionInvokeScopeSchema,
  payload: Schema.optionalKey(Schema.Unknown),
})
export type ExtensionFrameInvokeMessage = SchemaType<typeof extensionFrameInvokeMessageSchema>

export function extensionFrameConfig(input: {
  readonly entry: ExtensionContributionRegistryEntry
  readonly moduleUrl: string
  readonly surfacePayload?: JsonValue
}) {
  return {
    moduleUrl: input.moduleUrl,
    context: createOpenWaggleExtensionSurfaceContext({
      entry: input.entry,
      ...(input.surfacePayload === undefined ? {} : { surfacePayload: input.surfacePayload }),
      theme: createRendererExtensionTheme(),
    }),
  } satisfies ExtensionFrameConfig
}

export function decodeExtensionFrameMessage(value: unknown, frameId: string) {
  const decoded = safeDecodeUnknown(extensionFrameMessageSchema, value)
  if (!decoded.success || decoded.data.frameId !== frameId) {
    return null
  }
  return decoded.data
}

function invalidInvokeFailure(issues: readonly string[]) {
  const result: ExtensionInvokeResult = {
    ok: false,
    error: {
      code: OPENWAGGLE_EXTENSION_BROKER.FAILURE_CODE.INVALID_INPUT,
      message: 'Invalid extension capability invocation.',
      issues,
    },
  }
  return result
}

export function extensionInvokeInputFromFrame(
  entry: ExtensionContributionRegistryEntry,
  input: unknown,
) {
  const decoded = safeDecodeUnknown(extensionMountInvokeInputSchema, input)
  if (!decoded.success) {
    const result: ExtensionInvokeInput | ExtensionInvokeResult = invalidInvokeFailure(
      decoded.issues,
    )
    return result
  }

  const scope = decoded.data.scope
  if (
    (scope.kind === 'session' || scope.kind === 'branch') &&
    (entry.sessionId === undefined ||
      scope.sessionId !== entry.sessionId ||
      !entry.projectPaths.includes(scope.projectPath))
  ) {
    const result: ExtensionInvokeInput | ExtensionInvokeResult = {
      ok: false,
      error: {
        code: OPENWAGGLE_EXTENSION_BROKER.FAILURE_CODE.OUT_OF_SCOPE,
        message: 'Extension session scope does not match the mounted surface.',
      },
    }
    return result
  }

  const result: ExtensionInvokeInput | ExtensionInvokeResult = {
    ...decoded.data,
    extensionId: entry.extensionId,
    contributionId: entry.contributionId,
  } satisfies ExtensionInvokeInput
  return result
}

export function postFrameMessage(
  frameWindow: Pick<Window, 'postMessage'>,
  frameId: string,
  message:
    | { readonly type: 'dispose' }
    | {
        readonly type: 'configure'
        readonly config: ExtensionFrameConfig
      }
    | {
        readonly type: 'invoke-result'
        readonly requestId: string
        readonly result: ExtensionInvokeResult
      }
    | {
        readonly type: 'syntax-highlight-result'
        readonly requestId: string
        readonly result: OpenWaggleExtensionSyntaxHighlightResult
      }
    | {
        readonly type: 'choose-folder-result'
        readonly requestId: string
        readonly result: { readonly path: string } | null
      },
) {
  if (message.type === 'configure') {
    const decoded = safeDecodeUnknown(extensionFrameConfigSchema, message.config)
    if (!decoded.success) {
      return
    }
  }

  frameWindow.postMessage(
    {
      channel: EXTENSION_FRAME_MESSAGE_CHANNEL,
      frameId,
      ...message,
    },
    '*',
  )
}
