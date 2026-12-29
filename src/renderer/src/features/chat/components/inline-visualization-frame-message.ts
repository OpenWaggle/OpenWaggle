import { matchBy } from '@openwaggle/ts-match'
import {
  safeDecodeUnknown,
  Schema,
  type SchemaType,
  SchemaCheck,
  unknownField,
} from '@shared/schema'
import type { SessionId } from '@shared/types/brand'
import type {
  InlineVisualizationFrameEndReason,
  InlineVisualizationFrameError,
} from '@shared/types/inline-visualization'
import type { JsonValue } from '@shared/types/json'
import { decodeInlineVisualizationState } from '../state/inline-visualization-state'
import {
  openBrokeredVisualizationLink,
  saveBrokeredVisualizationDownload,
  sendBrokeredVisualizationFollowUp,
} from './inline-visualization-host'

const MIN_VISUALIZATION_HEIGHT = 1
const MAX_VISUALIZATION_HEIGHT = 10_000
const MIN_CAPABILITY_LENGTH = 16
/** The frame runtime trims to this too; the host does not trust a page-written length. */
const MAX_ERROR_MESSAGE_LENGTH = 300
const MAX_ERROR_URL_LENGTH = 500

const MAX_ERROR_TYPE_LENGTH = 40

function positiveInteger(value: number | undefined) {
  return value !== undefined && Number.isInteger(value) && value > 0 ? value : undefined
}

function boundedVisualizationHeight(value: unknown) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return null
  return Math.ceil(Math.min(MAX_VISUALIZATION_HEIGHT, Math.max(MIN_VISUALIZATION_HEIGHT, value)))
}

interface FrameMessageContext {
  readonly interactionSessionId: SessionId | null
  readonly capability: { current: string | null }
  readonly brokerPending: { current: boolean }
  /** The frame's first message: its runtime is alive, and the page is still loading. */
  readonly onBootstrap: () => void
  /** The runtime says the page has parsed (`DOMContentLoaded`); a heartbeat answer is not this. */
  readonly onReady: () => void
  /** Any message the runtime authenticated: the frame is still running. */
  readonly onAlive: () => void
  readonly endFrame: (reason: InlineVisualizationFrameEndReason) => void
  readonly flushStateChange: () => void
  readonly sendTheme: () => void
  readonly postToFrame: (message: FollowUpResultMessage) => void
  /** The host could not read the visualization's source. */
  readonly onSourceUnavailable: (reason: string) => void
  /** An error the frame reported. It never ends the frame. */
  readonly onFrameError: (error: InlineVisualizationFrameError) => void
  /** More of the same errors, counted by the runtime instead of posted. */
  readonly onErrorRepeats: (count: number) => void
  readonly setHeight: (height: number) => void
  readonly onDismiss: () => void
  readonly scheduleStateChange: (state: JsonValue | null) => void
}

interface FollowUpResultMessage {
  readonly type: 'openwaggle:inline-visualization:follow-up-result'
  readonly requestId: string
  readonly accepted: boolean
}

const MESSAGE_PREFIX = 'openwaggle:inline-visualization:'

/** A message the visualization frame sends once it holds its capability. */
function capabilityMessage<const TName extends string, TFields extends Schema.Struct.Fields>(
  name: TName,
  fields: TFields,
) {
  return Schema.Struct({
    type: Schema.Literal(`${MESSAGE_PREFIX}${name}`),
    capability: Schema.String,
    ...fields,
  })
}

/**
 * Messages from the sandboxed visualization frame, which runs model-written code. A message whose
 * fields do not decode is ignored, as the hand-written checks did before.
 */
const frameMessageSchema = Schema.Union([
  Schema.Struct({
    type: Schema.Literal(`${MESSAGE_PREFIX}bootstrap`),
    capability: Schema.String.pipe(Schema.check(SchemaCheck.minLength(MIN_CAPABILITY_LENGTH))),
  }),
  capabilityMessage('ready', {}),
  capabilityMessage('pong', {}),
  capabilityMessage('open-link', { url: Schema.String }),
  capabilityMessage('follow-up', {
    prompt: Schema.String,
    requestId: Schema.String,
    title: Schema.optionalKey(Schema.String),
  }),
  capabilityMessage('download', {
    suggestedName: Schema.String,
    mimeType: Schema.String,
    base64Data: Schema.String,
  }),
  capabilityMessage('error', { reason: Schema.String }),
  capabilityMessage('frame-error', {
    kind: Schema.Literals([
      'script-error',
      'unhandled-rejection',
      'load-failed',
      'request-refused',
    ]),
    phase: Schema.Literals(['load', 'interaction']),
    errorType: Schema.String,
    message: Schema.String,
    line: Schema.optionalKey(Schema.Number),
    column: Schema.optionalKey(Schema.Number),
    url: Schema.optionalKey(Schema.String),
  }),
  capabilityMessage('error-repeats', { count: Schema.Number }),
  capabilityMessage('resize', { height: unknownField }),
  capabilityMessage('state', { state: unknownField }),
  capabilityMessage('dismiss', {}),
])

type FrameMessage = SchemaType<typeof frameMessageSchema>
type BrokeredMessage = Exclude<FrameMessage, { readonly type: `${typeof MESSAGE_PREFIX}bootstrap` }>
type FollowUpMessage = Extract<FrameMessage, { readonly type: `${typeof MESSAGE_PREFIX}follow-up` }>
type DownloadMessage = Extract<FrameMessage, { readonly type: `${typeof MESSAGE_PREFIX}download` }>
type FrameErrorMessage = Extract<
  FrameMessage,
  { readonly type: `${typeof MESSAGE_PREFIX}frame-error` }
>

function openLink(url: string, context: FrameMessageContext) {
  if (context.brokerPending.current) return
  context.brokerPending.current = true
  void openBrokeredVisualizationLink(url)
    .catch(() => false)
    .finally(() => {
      context.brokerPending.current = false
    })
}

function sendFollowUp(message: FollowUpMessage, context: FrameMessageContext) {
  if (context.interactionSessionId === null || context.brokerPending.current) return
  context.flushStateChange()
  context.brokerPending.current = true
  void sendBrokeredVisualizationFollowUp({
    sessionId: context.interactionSessionId,
    prompt: message.prompt,
    ...(message.title === undefined ? {} : { title: message.title }),
  })
    .then(
      (accepted) => accepted,
      () => false,
    )
    .then((accepted) => {
      context.postToFrame({
        type: 'openwaggle:inline-visualization:follow-up-result',
        requestId: message.requestId,
        accepted,
      })
    })
    .finally(() => {
      context.brokerPending.current = false
    })
}

function saveDownload(message: DownloadMessage, context: FrameMessageContext) {
  if (context.brokerPending.current) return
  context.brokerPending.current = true
  void saveBrokeredVisualizationDownload({
    suggestedName: message.suggestedName,
    mimeType: message.mimeType,
    base64Data: message.base64Data,
  })
    .catch(() => false)
    .finally(() => {
      context.brokerPending.current = false
    })
}

function frameError(message: FrameErrorMessage) {
  const line = positiveInteger(message.line)
  const column = positiveInteger(message.column)
  return {
    kind: message.kind,
    phase: message.phase,
    errorType: message.errorType.slice(0, MAX_ERROR_TYPE_LENGTH),
    message: message.message.slice(0, MAX_ERROR_MESSAGE_LENGTH),
    ...(line === undefined ? {} : { line }),
    ...(column === undefined ? {} : { column }),
    ...(message.url === undefined ? {} : { url: message.url.slice(0, MAX_ERROR_URL_LENGTH) }),
  } satisfies InlineVisualizationFrameError
}

function reportState(state: unknown, context: FrameMessageContext) {
  if (state === null) {
    context.scheduleStateChange(null)
    return
  }
  const decoded = decodeInlineVisualizationState(state)
  if (decoded !== null) context.scheduleStateChange(decoded)
}

function handleBrokeredMessage(message: BrokeredMessage, context: FrameMessageContext) {
  matchBy(message, 'type')
    .with(`${MESSAGE_PREFIX}ready`, () => {
      context.onReady()
      context.sendTheme()
    })
    .with(`${MESSAGE_PREFIX}pong`, () => {
      // The answer to a heartbeat: `onAlive` already counted it.
    })
    .with(`${MESSAGE_PREFIX}open-link`, (link) => {
      openLink(link.url, context)
    })
    .with(`${MESSAGE_PREFIX}follow-up`, (followUp) => {
      sendFollowUp(followUp, context)
    })
    .with(`${MESSAGE_PREFIX}download`, (download) => {
      saveDownload(download, context)
    })
    .with(`${MESSAGE_PREFIX}error`, (error) => {
      context.onSourceUnavailable(error.reason)
    })
    .with(`${MESSAGE_PREFIX}frame-error`, (error) => {
      context.onFrameError(frameError(error))
    })
    .with(`${MESSAGE_PREFIX}error-repeats`, (repeats) => {
      if (Number.isInteger(repeats.count) && repeats.count > 0) {
        context.onErrorRepeats(repeats.count)
      }
    })
    .with(`${MESSAGE_PREFIX}resize`, (resize) => {
      const height = boundedVisualizationHeight(resize.height)
      if (height !== null) context.setHeight(height)
    })
    .with(`${MESSAGE_PREFIX}state`, (state) => {
      reportState(state.state, context)
    })
    .with(`${MESSAGE_PREFIX}dismiss`, () => {
      context.onDismiss()
    })
    .exhaustive()
}

function handleBootstrap(capability: string, context: FrameMessageContext) {
  if (context.capability.current === null) {
    context.capability.current = capability
    context.onBootstrap()
    return
  }
  // Every document the runtime starts in makes a fresh capability: a new one is a new page.
  if (capability !== context.capability.current) context.endFrame('navigated')
}

/**
 * Handles one message from the frame. A frame that bootstraps again under a new capability has
 * loaded another document, and one that sends protocol messages under another capability no longer
 * speaks the protocol: the host ends both.
 */
export function handleInlineVisualizationFrameMessage(
  value: unknown,
  context: FrameMessageContext,
) {
  const decoded = safeDecodeUnknown(frameMessageSchema, value)
  if (!decoded.success) return
  const message = decoded.data
  if (message.type === `${MESSAGE_PREFIX}bootstrap`) {
    handleBootstrap(message.capability, context)
    return
  }
  if (context.capability.current === null) return
  if (message.capability !== context.capability.current) {
    context.endFrame('protocol-lost')
    return
  }
  context.onAlive()
  handleBrokeredMessage(message, context)
}
