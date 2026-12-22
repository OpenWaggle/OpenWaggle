import { OPENWAGGLE_EXTENSION_BROKER } from '@shared/constants/extension-broker'
import type {
  ExtensionCapabilityAuditEntry,
  ExtensionInvokeFailureCode,
  ExtensionInvokeInput,
  ExtensionInvokeResult,
  ExtensionInvokeSuccessValue,
} from '@shared/types/extension-broker'
import * as Effect from 'effect/Effect'
import { AppLogger } from '../services/logger-service'
import { makeCapabilityAudit } from './extension-capability-broker-model'

const { CAPABILITY, METHOD, OUTCOME } = OPENWAGGLE_EXTENSION_BROKER

/**
 * Calls an extension makes at a high rate while it indexes or searches: a vault sync runs
 * thousands of queries. A success is logged at debug, so the log is not drowned; a refusal of one
 * still logs at info, like every other call.
 */
const HIGH_VOLUME_CALLS: ReadonlySet<string> = new Set([
  `${CAPABILITY.SQLITE}:${METHOD.QUERY}`,
  `${CAPABILITY.SQLITE}:${METHOD.GET}`,
  `${CAPABILITY.EMBEDDINGS}:${METHOD.EMBED}`,
])

function isHighVolumeSuccess(audit: ExtensionCapabilityAuditEntry) {
  return (
    audit.outcome === OUTCOME.SUCCEEDED &&
    HIGH_VOLUME_CALLS.has(`${audit.capability}:${audit.method}`)
  )
}

function logAudit(audit: ExtensionCapabilityAuditEntry) {
  return Effect.gen(function* () {
    const logger = yield* AppLogger
    const data: Readonly<Record<string, unknown>> = {
      extensionId: audit.extensionId,
      contributionId: audit.contributionId,
      capability: audit.capability,
      method: audit.method,
      scope: audit.scope,
      outcome: audit.outcome,
      timestamp: audit.timestamp,
      ...(audit.failureCode !== undefined ? { failureCode: audit.failureCode } : {}),
    }
    const log = isHighVolumeSuccess(audit) ? logger.debug : logger.info
    yield* log('extension-broker', 'Extension capability call audited', data)
  })
}

export function auditedFailure(input: {
  readonly invocation: ExtensionInvokeInput
  readonly code: ExtensionInvokeFailureCode
  readonly message: string
  readonly timestamp: number
  readonly issues?: readonly string[]
}) {
  const audit = makeCapabilityAudit({
    invocation: input.invocation,
    outcome: OPENWAGGLE_EXTENSION_BROKER.OUTCOME.REJECTED,
    timestamp: input.timestamp,
    failureCode: input.code,
  })
  const result: ExtensionInvokeResult = {
    ok: false,
    error: {
      code: input.code,
      message: input.message,
      ...(input.issues !== undefined ? { issues: input.issues } : {}),
    },
    audit,
  }

  return logAudit(audit).pipe(Effect.as(result))
}

export function auditedSuccess(input: {
  readonly invocation: ExtensionInvokeInput
  readonly value: ExtensionInvokeSuccessValue
  readonly timestamp: number
}) {
  const audit = makeCapabilityAudit({
    invocation: input.invocation,
    outcome: OPENWAGGLE_EXTENSION_BROKER.OUTCOME.SUCCEEDED,
    timestamp: input.timestamp,
  })
  const result: ExtensionInvokeResult = {
    ok: true,
    value: input.value,
    audit,
  }

  return logAudit(audit).pipe(Effect.as(result))
}

/** The refusal of an invocation whose payload contains itself, which no payload schema accepts. */
export function cyclicPayloadFailure(invocation: ExtensionInvokeInput, timestamp: number) {
  return auditedFailure({
    invocation,
    code: OPENWAGGLE_EXTENSION_BROKER.FAILURE_CODE.INVALID_PAYLOAD,
    message: 'The payload contains itself; a capability payload must be a tree of values.',
    timestamp,
  })
}
