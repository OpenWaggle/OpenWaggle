import { sha256 } from '../../platform/hashing'
import type { AgentSession, SessionEntry } from '@earendil-works/pi-coding-agent'
import { ATTACHMENT } from '@shared/constants/resource-limits'
import { Schema, type SchemaType, safeDecodeUnknown, SchemaCheck } from '@shared/schema'
import { messageChangeRequestWatchOriginSchema } from '@shared/schemas/change-request-watch'
import { messageScheduledTaskOriginSchema } from '@shared/schemas/message-scheduled-task-origin'
import { messageSenderOriginSchema } from '@shared/schemas/message-sender-origin'
import { messageVisualizationCheckOriginSchema } from '@shared/schemas/visualization-check'
import { preparedAttachmentSchema } from '@shared/schemas/validation'
import type { MessageScheduledTaskOrigin, MessageSenderOrigin } from '@shared/types/agent'
import type { MessageChangeRequestWatchOrigin } from '@shared/types/change-request-watch'
import type { MessageVisualizationCheckOrigin } from '@shared/types/visualization-check'
import { boundedAttachmentText } from '@shared/utils/attachment-text'
import {
  buildPersistedUserMessageParts,
  type PersistedUserMessagePartsPayload,
} from '../../../agent/shared'
import { stripAtomicVisualizationContext } from '../pi-runtime-input'

export const OPENWAGGLE_USER_INPUT_CUSTOM_TYPE = 'openwaggle-user-input'

/**
 * A recorded attachment. Projections written before display parts were bounded hold an auto-paste's
 * whole prompt as its text, so the text is read at any length and bounded on the way out.
 */
const projectedAttachmentSchema = Schema.Struct({
  ...preparedAttachmentSchema.fields,
  extractedText: Schema.String.pipe(Schema.check(SchemaCheck.maxLength(ATTACHMENT.MAX_SIZE_BYTES))),
})

const userInputProjectionSchema = Schema.Struct({
  version: Schema.Literal(1),
  parts: Schema.Array(
    Schema.Union([
      Schema.Struct({ type: Schema.Literal('text'), text: Schema.String }),
      Schema.Struct({ type: Schema.Literal('attachment'), attachment: projectedAttachmentSchema }),
    ]),
  ),
  durableTextSha256: Schema.optionalKey(
    Schema.String.pipe(Schema.check(SchemaCheck.pattern(/^[a-f0-9]{64}$/))),
  ),
  /** The Scheduled task whose run sent this message, recorded by the Host (ADR 0057). */
  scheduledTask: Schema.optionalKey(messageScheduledTaskOriginSchema),
  /** The Change request watch whose wake sent this message, recorded by the Host. */
  changeRequestWatch: Schema.optionalKey(messageChangeRequestWatchOriginSchema),
  /** The failed Visualization check whose automatic Follow-up sent this message, recorded by the Host. */
  visualizationCheck: Schema.optionalKey(messageVisualizationCheckOriginSchema),
  /** Non-desktop caller that sent this message, recorded by the Host. */
  sender: Schema.optionalKey(messageSenderOriginSchema),
})

/** Who sent a prompt the person did not type, as the Host's own records say. */
export interface UserInputOrigin {
  readonly scheduledTask?: MessageScheduledTaskOrigin
  readonly changeRequestWatch?: MessageChangeRequestWatchOrigin
  readonly visualizationCheck?: MessageVisualizationCheckOrigin
  readonly sender?: MessageSenderOrigin
}

interface ProjectionSession {
  readonly sessionManager: Pick<AgentSession['sessionManager'], 'appendCustomEntry'>
  readonly subscribe: AgentSession['subscribe']
}
type SessionEvent = Parameters<Parameters<AgentSession['subscribe']>[0]>[0]
interface PendingProjection {
  readonly payload: PersistedUserMessagePartsPayload
  readonly origin?: UserInputOrigin
  readonly signal?: AbortSignal
  cancel: () => void
}
interface ProjectionQueue {
  readonly pending: PendingProjection[]
  stop: () => void
}

const projectionQueues = new WeakMap<object, ProjectionQueue>()

export function buildUserInputProjection(
  payload: PersistedUserMessagePartsPayload,
  durableText?: string,
  origin?: UserInputOrigin,
) {
  return {
    version: 1 as const,
    parts: buildPersistedUserMessageParts(payload),
    ...(origin?.scheduledTask ? { scheduledTask: origin.scheduledTask } : {}),
    ...(origin?.changeRequestWatch ? { changeRequestWatch: origin.changeRequestWatch } : {}),
    ...(origin?.visualizationCheck ? { visualizationCheck: origin.visualizationCheck } : {}),
    ...(origin?.sender ? { sender: origin.sender } : {}),
    ...(durableText === undefined
      ? {}
      : {
          durableTextSha256: sha256(stripAtomicVisualizationContext(durableText), 'hex'),
        }),
  }
}

function userMessageText(event: SessionEvent) {
  if (event.type !== 'message_start' || event.message.role !== 'user') return null
  const { content } = event.message
  return typeof content === 'string'
    ? content
    : (content.find((part) => part.type === 'text')?.text ?? '')
}

function closeEmptyQueue(session: ProjectionSession, queue: ProjectionQueue) {
  if (queue.pending.length > 0) return
  queue.stop()
  projectionQueues.delete(session)
}

function projectionQueue(session: ProjectionSession) {
  const existing = projectionQueues.get(session)
  if (existing) return existing

  const queue: ProjectionQueue = { pending: [], stop: () => undefined }
  projectionQueues.set(session, queue)
  queue.stop = session.subscribe((event) => {
    const durableText = userMessageText(event)
    if (durableText === null) return
    const pending = queue.pending.shift()
    if (!pending) return
    pending.signal?.removeEventListener('abort', pending.cancel)
    session.sessionManager.appendCustomEntry(
      OPENWAGGLE_USER_INPUT_CUSTOM_TYPE,
      buildUserInputProjection(pending.payload, durableText, pending.origin),
    )
    closeEmptyQueue(session, queue)
  })
  return queue
}

/**
 * Appends display-only input immediately before Pi persists the corresponding user message. A
 * Scheduled task run's prompt also records the task it came from, which the transcript shows.
 */
export function enqueueUserInputProjection(
  session: ProjectionSession,
  payload: PersistedUserMessagePartsPayload,
  signal?: AbortSignal,
  origin?: UserInputOrigin,
) {
  const queue = projectionQueue(session)
  const pending: PendingProjection = {
    payload,
    ...(origin ? { origin } : {}),
    ...(signal ? { signal } : {}),
    cancel: () => {
      const index = queue.pending.indexOf(pending)
      if (index < 0) return
      queue.pending.splice(index, 1)
      signal?.removeEventListener('abort', pending.cancel)
      closeEmptyQueue(session, queue)
    },
  }
  queue.pending.push(pending)
  signal?.addEventListener('abort', pending.cancel, { once: true })
  if (signal?.aborted) pending.cancel()
  return pending.cancel
}

type ProjectedUserPart = SchemaType<typeof userInputProjectionSchema>['parts'][number]

function boundedPart(part: ProjectedUserPart) {
  const result: ProjectedUserPart =
    part.type === 'attachment'
      ? {
          ...part,
          attachment: {
            ...part.attachment,
            extractedText: boundedAttachmentText(part.attachment.extractedText),
          },
        }
      : part
  return result
}

function decodeProjection(value: unknown) {
  const decoded = safeDecodeUnknown(userInputProjectionSchema, value)
  return decoded.success ? { ...decoded.data, parts: decoded.data.parts.map(boundedPart) } : null
}

export function decodeUserInputProjection(value: unknown) {
  const part: readonly ProjectedUserPart[] | null = decodeProjection(value)?.parts ?? null
  return part
}

/**
 * The display projection recorded for the user message whose parent is `parentId`: the nearest
 * projection entry above it, without crossing another message.
 */
export function findUserInputProjection(
  parentId: string | null,
  entryById: ReadonlyMap<string, SessionEntry>,
) {
  let currentId = parentId
  while (currentId) {
    const entry = entryById.get(currentId)
    if (!entry || entry.type === 'message') return null
    if (entry.type === 'custom' && entry.customType === OPENWAGGLE_USER_INPUT_CUSTOM_TYPE) {
      const projection = decodeProjection(entry.data)
      return projection
        ? {
            parts: projection.parts,
            durableTextSha256: projection.durableTextSha256 ?? null,
            scheduledTask: projection.scheduledTask ?? null,
            changeRequestWatch: projection.changeRequestWatch ?? null,
            visualizationCheck: projection.visualizationCheck ?? null,
            sender: projection.sender ?? null,
          }
        : null
    }
    currentId = entry.parentId
  }
  return null
}
