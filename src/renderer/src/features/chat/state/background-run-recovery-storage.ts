import { Schema, safeDecodeUnknown } from '@shared/schema'
import { worktreeLaunchSnapshotSchema } from '@shared/schemas/background-run'
import { agentSendPayloadSchema, toAgentSendPayload } from '@shared/schemas/validation'
import { toWaggleConfig, waggleConfigSchema } from '@shared/schemas/waggle'
import type { WorktreeLaunchSnapshot } from '@shared/types/background-run'
import { SessionId, SupportedModelId } from '@shared/types/brand'
import { isPopOutWindow } from '@/shared/lib/window-role'
import type { FirstSendRecovery } from './background-run-store'

/**
 * Version 2 carries launch stages and steps that a version-1 renderer cannot decode. Writing them
 * under the old key made an older renderer (after an update-track downgrade) discard the whole
 * blob, including other Sessions' first-send payloads. The old key is still read once, to migrate.
 */
export const BACKGROUND_RUN_RECOVERY_STORAGE_KEY = 'openwaggle:background-run-recovery:v2'
const LEGACY_BACKGROUND_RUN_RECOVERY_STORAGE_KEY = 'openwaggle:background-run-recovery:v1'
const LEGACY_RECOVERY_STORAGE_VERSION = 1
const RECOVERY_STORAGE_VERSION = 2

const persistedLaunchSchema = Schema.Struct({
  sessionId: Schema.String,
  launch: worktreeLaunchSnapshotSchema,
})

const persistedFirstSendSchema = Schema.Struct({
  sessionId: Schema.String,
  payload: agentSendPayloadSchema,
  waggleConfig: Schema.NullOr(waggleConfigSchema),
  model: Schema.String,
})

/** Entries decode one by one, so one entry this renderer cannot read never costs the others. */
const persistedRecoverySchema = Schema.Struct({
  version: Schema.Literals([LEGACY_RECOVERY_STORAGE_VERSION, RECOVERY_STORAGE_VERSION]),
  launches: Schema.Array(Schema.Unknown),
  recoveries: Schema.Array(Schema.Unknown),
})

function decodeEach<A, I>(entries: readonly unknown[], schema: Schema.Codec<A, I>) {
  return entries.flatMap((entry) => {
    const decoded = safeDecodeUnknown(schema, entry)
    return decoded.success ? [decoded.data] : []
  })
}

interface RecoverableBackgroundRuns {
  readonly launches: Map<SessionId, WorktreeLaunchSnapshot>
  readonly recoveries: Map<SessionId, FirstSendRecovery>
}

function storage() {
  try {
    return typeof window === 'undefined' ? null : window.localStorage
  } catch {
    return null
  }
}

/**
 * Only the main window writes the recovery data. First sends happen there, and the blob is
 * written whole from a window's own copy, so a write from a Session pop-out's copy would remove
 * or revert the main window's (`docs/specs/session-pop-out.md`, "State shared between windows").
 * The pop-out still reads it.
 */
function writableStorage() {
  return isPopOutWindow() ? null : storage()
}

function compactRecoveryPayload(recovery: FirstSendRecovery) {
  return {
    ...recovery,
    payload: {
      ...recovery.payload,
      attachments: recovery.payload.attachments.map((attachment) => ({
        ...attachment,
        // Main owns the durable capability and rehydrates extracted contents from disk.
        // Keeping megabytes of extracted text here exceeds localStorage quotas.
        extractedText: '',
      })),
    },
  }
}

export function loadRecoverableBackgroundRuns() {
  const empty: RecoverableBackgroundRuns = {
    launches: new Map<SessionId, WorktreeLaunchSnapshot>(),
    recoveries: new Map<SessionId, FirstSendRecovery>(),
  }
  const target = storage()
  if (!target) return empty

  const key = target.getItem(BACKGROUND_RUN_RECOVERY_STORAGE_KEY)
    ? BACKGROUND_RUN_RECOVERY_STORAGE_KEY
    : LEGACY_BACKGROUND_RUN_RECOVERY_STORAGE_KEY
  try {
    const raw = target.getItem(key)
    if (!raw) return empty
    const decoded = safeDecodeUnknown(persistedRecoverySchema, JSON.parse(raw))
    if (!decoded.success) {
      writableStorage()?.removeItem(key)
      return empty
    }
    return {
      launches: new Map(
        decodeEach(decoded.data.launches, persistedLaunchSchema).map(({ sessionId, launch }) => [
          SessionId(sessionId),
          launch,
        ]),
      ),
      recoveries: new Map(
        decodeEach(decoded.data.recoveries, persistedFirstSendSchema).map(
          ({ sessionId, payload, waggleConfig, model }) => [
            SessionId(sessionId),
            {
              payload: toAgentSendPayload(payload),
              waggleConfig: waggleConfig ? toWaggleConfig(waggleConfig) : null,
              model: SupportedModelId(model),
            },
          ],
        ),
      ),
    } satisfies RecoverableBackgroundRuns
  } catch {
    writableStorage()?.removeItem(key)
    return empty
  }
}

export function persistRecoverableBackgroundRuns(input: RecoverableBackgroundRuns) {
  const target = writableStorage()
  if (!target) return
  // The legacy copy has been migrated into memory; leaving it would resurrect stale recoveries.
  target.removeItem(LEGACY_BACKGROUND_RUN_RECOVERY_STORAGE_KEY)
  if (input.launches.size === 0 && input.recoveries.size === 0) {
    target.removeItem(BACKGROUND_RUN_RECOVERY_STORAGE_KEY)
    return
  }

  try {
    target.setItem(
      BACKGROUND_RUN_RECOVERY_STORAGE_KEY,
      JSON.stringify({
        version: RECOVERY_STORAGE_VERSION,
        launches: [...input.launches].map(([sessionId, launch]) => ({ sessionId, launch })),
        recoveries: [...input.recoveries].map(([sessionId, recovery]) => ({
          sessionId,
          ...compactRecoveryPayload(recovery),
        })),
      }),
    )
  } catch {
    // Recovery is best-effort; storage can be disabled or over quota.
  }
}
