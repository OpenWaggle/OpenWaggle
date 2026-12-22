import type { LocalSessionSocket } from './local-session-socket'
import type { LocalSessionProfileManagementResponse } from '@shared/types/local-session-profile-management'
import { errorCode } from '@shared/utils/node-error'
import { createLogger } from '../logger'
import { isInterruptedRunRejection } from '../utils/describe-error'
import { encodeLocalSessionFrameSegments } from './local-session-framing'
import {
  type LocalSessionOutboundByteBudget,
  LocalSessionOutboundCapacityError,
  type LocalSessionOutboundOwner,
} from './local-session-outbound-budget'
import { SerializedLocalSessionFrame } from './local-session-serialized-frame'

const logger = createLogger('session-host/outbound')

/** The message Effect gives a tagged error that was created without one. */
const EFFECT_DEFAULT_ERROR_MESSAGE = 'An error has occurred'

function stringField(value: object, key: string) {
  const field: unknown = Reflect.get(value, key)
  return typeof field === 'string' && field.length > 0 ? field : undefined
}

const MAX_DESCRIBED_CAUSES = 3
const MAX_DETAIL_LENGTH = 500
/**
 * Fields of a structured cause that identify what failed. Only these are shown, so a cause
 * that carries credentials, settings, or payloads never reaches a client.
 */
const DESCRIBED_DETAIL_FIELDS = ['reason', 'projectPath', 'sessionId', 'workspaceId', 'runId']

function describeDetails(value: object) {
  const details = DESCRIBED_DETAIL_FIELDS.flatMap((key) => {
    const field = stringField(value, key)
    return field ? [`${key}=${field}`] : []
  }).join(', ')
  if (!details) return undefined
  return details.length > MAX_DETAIL_LENGTH ? `${details.slice(0, MAX_DETAIL_LENGTH)}…` : details
}

/** A thrown value that is not an object; a function is named, since its source says nothing. */
function describeThrownValue(value: unknown) {
  if (typeof value === 'string') return value
  if (typeof value === 'function') return value.name || 'anonymous function'
  if (
    typeof value === 'number' ||
    typeof value === 'bigint' ||
    typeof value === 'boolean' ||
    typeof value === 'symbol'
  ) {
    return String(value)
  }
  return value === null ? 'null' : undefined
}

function describeFailure(failure: unknown, depth = 0): string | undefined {
  if (typeof failure !== 'object' || failure === null) return describeThrownValue(failure)
  const message = stringField(failure, 'message')
  if (message && message !== EFFECT_DEFAULT_ERROR_MESSAGE) return message
  // A tagged error without a message still says what failed through its tag, code,
  // operation, and underlying cause.
  const tag = stringField(failure, '_tag')
  const code = stringField(failure, 'code')
  const label = [tag, code].filter(Boolean).join(': ')
  const operation = stringField(failure, 'operation')
  if (!tag && !code && !operation) return describeDetails(failure)
  const cause = 'cause' in failure ? failure.cause : undefined
  const reason = depth < MAX_DESCRIBED_CAUSES ? describeFailure(cause, depth + 1) : undefined
  const described = [
    label ? `${label}${operation ? ` (${operation})` : ''}` : operation,
    reason,
  ].filter(Boolean)
  return described.length > 0 ? described.join(': ') : undefined
}

/** Shown when a failure names nothing safe to show; its details stay in the Host. */
const UNDESCRIBED_FAILURE = 'The Session Host could not complete the request.'

/**
 * The peer of the Local Session socket went away while a frame was written, so the write failed
 * with a disconnect verdict such as EPIPE. This is how a client exits, not an anomaly: callers
 * treat it as the end of the connection instead of reporting it.
 */
export class LocalSessionClientDisconnectedError extends Error {
  constructor() {
    super('The Local Session client disconnected before its frame was written.')
  }
}

/** Write failures that mean the peer is gone, rather than that something went wrong. */
const CLIENT_DISCONNECT_ERROR_CODES = new Set([
  'EPIPE',
  'ECONNRESET',
  'ESHUTDOWN',
  'ERR_STREAM_DESTROYED',
  'ERR_STREAM_WRITE_AFTER_END',
  'ERR_STREAM_ALREADY_FINISHED',
  'ERR_SOCKET_CLOSED',
])

function isClientDisconnect(error: unknown, socket: LocalSessionSocket) {
  const code = errorCode(error)
  return (
    (typeof code === 'string' && CLIENT_DISCONNECT_ERROR_CODES.has(code)) ||
    socket.destroyed ||
    !socket.writable
  )
}

export function describeLocalSessionServerError(error: unknown) {
  const described = describeServerError(error)
  return described.trim() === '' ? UNDESCRIBED_FAILURE : described
}

function describeServerError(error: unknown) {
  // A rejected run carries its first failure, else its first defect; an interrupted one, neither.
  if (isInterruptedRunRejection(error)) return UNDESCRIBED_FAILURE
  return describeFailure(error) ?? (error instanceof Error ? error.message : UNDESCRIBED_FAILURE)
}

function writeSocketSegment(socket: LocalSessionSocket, segment: Buffer) {
  return new Promise<void>((resolve, reject) => {
    socket.write(segment, (error) => {
      if (!error) {
        resolve()
        return
      }
      if (isClientDisconnect(error, socket)) reject(new LocalSessionClientDisconnectedError())
      else reject(error)
    })
  })
}

/**
 * Frames are written in slices of at most this, the wire bytes unchanged, so a client reading a
 * large frame slowly shows its progress to the outbound budget long before its stop time.
 */
const WRITE_SLICE_BYTES = 1024 * 1024
/** A capacity wait or encode longer than this is logged with split timing and payload size. */
const LOGGED_CAPACITY_WAIT_MS = 1_000
const MAX_FRAME_LABEL_LENGTH = 96
const SAFE_FRAME_LABEL_PATTERN = /^[A-Za-z0-9._:-]+$/u

function safeFrameLabel(label: string | undefined) {
  if (!label || label.length > MAX_FRAME_LABEL_LENGTH) return undefined
  return SAFE_FRAME_LABEL_PATTERN.test(label) ? label : undefined
}

function describeOutboundFrameLabel(value: unknown) {
  if (value instanceof SerializedLocalSessionFrame) return safeFrameLabel(value.kind) ?? 'frame'
  if (typeof value === 'object' && value !== null) {
    return safeFrameLabel(stringField(value, 'kind')) ?? 'frame'
  }
  return 'frame'
}

function budgetUsage(budget: LocalSessionOutboundByteBudget) {
  return {
    pendingBytes: budget.pendingBytes,
    peakBytes: budget.peakBytes,
    maxBytes: budget.maxBytes,
  }
}

const outboundOwners = new WeakMap<LocalSessionSocket, LocalSessionOutboundOwner>()

/** One owner per socket, so the budget closes a connection once however many frames it holds. */
function outboundOwner(input: FrameWriteInput) {
  const known = outboundOwners.get(input.socket)
  if (known) return known
  const { socket, budget, peer } = input
  const owner: LocalSessionOutboundOwner = {
    evict: (unreadForMs) => {
      logger.warn('Closing a Local Session connection that stopped reading its frames.', {
        peer: peer?.(),
        unreadForMs: Math.round(unreadForMs),
        ...budgetUsage(budget),
      })
      socket.destroy()
    },
  }
  outboundOwners.set(socket, owner)
  return owner
}

interface FrameWriteInput {
  readonly socket: LocalSessionSocket
  readonly value: unknown
  readonly budget: LocalSessionOutboundByteBudget
  readonly signal: AbortSignal
  /** Names the connection's caller in logs, such as `gui:local-user`. */
  readonly peer?: () => string | undefined
  /** The most bytes the frame encodes to, for small frames such as the handshake's. */
  readonly maxBytes?: number
  /** Redacted static label (command name or event kind) for outbound wait diagnostics. */
  readonly label?: string
}

function logSlowOutboundFrame(
  input: FrameWriteInput,
  lease: {
    readonly payload: Buffer
    readonly capacityWaitMs: number
    readonly encodeMs: number
  },
) {
  const label = safeFrameLabel(input.label) ?? describeOutboundFrameLabel(input.value)
  const fields = {
    peer: input.peer?.(),
    label,
    capacityWaitMs: Math.round(lease.capacityWaitMs),
    encodeMs: Math.round(lease.encodeMs),
    payloadBytes: lease.payload.byteLength,
    ...budgetUsage(input.budget),
  }
  if (lease.capacityWaitMs > LOGGED_CAPACITY_WAIT_MS) {
    logger.warn('A Local Session frame waited for outbound capacity.', fields)
    return
  }
  if (lease.encodeMs > LOGGED_CAPACITY_WAIT_MS) {
    logger.warn('A Local Session frame took long to encode.', fields)
  }
}

export async function writeLocalSessionSocketFrame(input: FrameWriteInput) {
  const lease = await input.budget
    .encode(
      input.value,
      input.signal,
      outboundOwner(input),
      input.maxBytes === undefined ? {} : { maxBytes: input.maxBytes },
    )
    .catch((error: unknown) => {
      if (error instanceof LocalSessionOutboundCapacityError) {
        // No open connection left a frame unread long enough to close it within the wait.
        logger.warn('Closing a Local Session connection: the outbound byte budget stayed full.', {
          peer: input.peer?.(),
          ...budgetUsage(input.budget),
        })
        input.socket.destroy()
      }
      throw error
    })
  logSlowOutboundFrame(input, lease)
  const release = lease.release
  input.socket.once('close', release)
  try {
    if (input.signal.aborted || input.socket.destroyed || !input.socket.writable) {
      throw new Error('Local Session client disconnected before its response was written.')
    }
    for (const segment of encodeLocalSessionFrameSegments(lease.payload)) {
      for (let offset = 0; offset < segment.byteLength; offset += WRITE_SLICE_BYTES) {
        // The guard above ran before the first write; a large frame spans several writes, and
        // the peer can go away in between, where the next write would only fail with EPIPE.
        if (input.signal.aborted || input.socket.destroyed || !input.socket.writable) {
          throw new LocalSessionClientDisconnectedError()
        }
        await writeSocketSegment(input.socket, segment.subarray(offset, offset + WRITE_SLICE_BYTES))
        // The client read this slice, so it has not stopped reading.
        lease.touch()
      }
    }
  } finally {
    input.socket.off('close', release)
    release()
  }
}

interface LocalAccessPayload {
  readonly contract: 'local-access-v1'
  readonly response: LocalSessionProfileManagementResponse
}

function isLocalAccessPayload(value: unknown): value is LocalAccessPayload {
  return (
    typeof value === 'object' &&
    value !== null &&
    'contract' in value &&
    value.contract === 'local-access-v1' &&
    'response' in value
  )
}

export function invalidatedProfileId(value: unknown) {
  if (!isLocalAccessPayload(value)) return
  const outcome = value.response.outcome
  return outcome.effect === 'profile-revoked' || outcome.effect === 'profile-rotated'
    ? outcome.profile.id
    : undefined
}

export function refreshedProfileId(value: unknown) {
  if (!isLocalAccessPayload(value)) return
  const outcome = value.response.outcome
  return outcome.effect === 'profile-updated' ? outcome.profile.id : undefined
}
