import type { TerminalAttachResult, TerminalKey, TerminalOpenInput } from '@shared/types/terminal'
import { terminalKeyOf } from '@shared/types/terminal'
import { normalizeTerminalEnvironment } from '@shared/utils/terminal-environment'
import * as Effect from 'effect/Effect'
import { createLogger } from '../../logger'
import type { TerminalOpenOptions } from '../../ports/terminal-service'
import { assertTerminalRecordCapacity } from './terminal-capacity'
import { ownerKeyFromTerminalKey } from './terminal-history-files'
import { createTerminalHistorySanitizer } from './terminal-history-sanitizer'
import type { PendingTerminalInput } from './terminal-input-idempotency'
import { resolveTerminalAlias } from './terminal-key-aliases'
import {
  activateInputGenerationForLaunch,
  adoptPreOpenInput,
  discardEmptyPendingLaunchState,
} from './terminal-launch-input-state'
import {
  decideTerminalAttach,
  decideTerminalOpen,
  refuseRefusedShellStart,
} from './terminal-open-semantics'
import {
  enqueueTerminalOperation,
  type TerminalOperationQueue,
  terminalOperationBlockDisposition,
  waitForTerminalScopeOperation,
} from './terminal-operation-queue'
import type { TerminalRecord } from './terminal-records'
import { coldTerminalReplay, savedColdReplaySessionBoundary } from './terminal-replay'
import type { TerminalRuntime } from './terminal-runtime'
import { clampReplay, endedSnapshot, missingCwdSnapshot } from './terminal-open-snapshots'
import { validateTerminalCwd } from './terminal-shell'

const logger = createLogger('terminal-service-actions')

export const CLOSED_SNAPSHOT: TerminalAttachResult = {
  history: '',
  outputBytes: 0,
  outputGeneration: 0,
  readiness: null,
  pendingInputBytes: 0,
  running: false,
  cwdMissing: true,
  processName: null,
  ports: [],
  projectActionPending: false,
}

export interface TerminalActionContext {
  readonly runtime: TerminalRuntime
  readonly isClosing: () => boolean
  readonly inFlightOpens: Map<TerminalKey, Promise<TerminalAttachResult>>
  readonly operationQueue: TerminalOperationQueue
  readonly pendingInputByKey: Map<TerminalKey, PendingTerminalInput>
  readonly terminalKeyAliases: Map<TerminalKey, TerminalKey>
  readonly moveAttachments: (fromKey: TerminalKey, toKey: TerminalKey) => Promise<void>
  readonly onRecordsRekeyed: () => void
}

export function resolveTerminalKey(context: TerminalActionContext, key: TerminalKey) {
  return resolveTerminalAlias(context.terminalKeyAliases, key)
}

function snapshotReadiness(record: TerminalRecord) {
  return {
    phase: record.readinessPhase,
    generation: record.readinessGeneration,
  } as const
}

export function runningSnapshot(record: TerminalRecord, history: string) {
  const portPreviews = record.activity?.portPreviews ?? []
  const result: TerminalAttachResult = {
    inputIncarnation: record.inputIncarnation,
    history: clampReplay(history),
    outputBytes: record.outputBytes,
    outputGeneration: record.outputGeneration,
    readiness: snapshotReadiness(record),
    pendingInputBytes: record.pendingInputBytes,
    running: true,
    processName: record.activity?.processName ?? null,
    ports: record.activity?.ports ?? [],
    ...(portPreviews.length === 0 ? {} : { portPreviews }),
    projectActionPending: record.projectAction !== null,
  }
  return result
}

function liveReplay(record: TerminalRecord) {
  return record.scrollback.toString() + record.sanitizer.pendingRawTail()
}

export function openTerminalAction(
  context: TerminalActionContext,
  input: TerminalOpenInput,
  options: TerminalOpenOptions = {},
): Effect.Effect<TerminalAttachResult, Error> {
  return Effect.suspend(() => {
    const requestedKey = terminalKeyOf(input.ownerKey, input.terminalId)
    const key = resolveTerminalKey(context, requestedKey)
    const existing = context.runtime.records.get(key)
    const normalizedInput =
      key === requestedKey
        ? input
        : { ...input, ownerKey: existing?.ownerKey ?? ownerKeyFromTerminalKey(key) }
    const blockDispositions = [
      terminalOperationBlockDisposition(context.operationQueue, {
        key: requestedKey,
        ownerKey: input.ownerKey,
        cwd: input.cwd,
      }),
      terminalOperationBlockDisposition(context.operationQueue, {
        key,
        ownerKey: normalizedInput.ownerKey,
        cwd: normalizedInput.cwd,
      }),
    ]
    if (context.isClosing() || blockDispositions.includes('cancel')) {
      return Effect.succeed(CLOSED_SNAPSHOT)
    }
    if (blockDispositions.includes('retry')) {
      return Effect.promise(() => waitForTerminalScopeOperation(context.operationQueue)).pipe(
        Effect.andThen(openTerminalAction(context, input, options)),
      )
    }
    assertTerminalRecordCapacity(context, key, normalizedInput.ownerKey)
    // Register the newest renderer stream before the queued open operation
    // begins. A write sent immediately after invoke(open) can then stage behind
    // an existing record or an earlier pre-open batch with sequence zero.
    activateInputGenerationForLaunch(context, key, input.inputGeneration)
    // Every lifecycle mutation for a terminal shares this queue. A later open
    // keeps its own cwd, env, geometry, and renderer nonce while same-context
    // overlaps still reuse the one record whose spawn is already in progress.
    const started = enqueueTerminalOperation(
      context.operationQueue,
      key,
      () => Effect.runPromise(openOnce(context, normalizedInput, options)),
      normalizedInput.cwd,
    )
    context.inFlightOpens.set(key, started)
    void started
      .finally(() => {
        if (context.inFlightOpens.get(key) === started) {
          context.inFlightOpens.delete(key)
          discardEmptyPendingLaunchState(context, key)
        }
      })
      .catch(() => undefined)
    return Effect.tryPromise({ try: () => started, catch: asError })
  })
}

const asError = (error: unknown) => (error instanceof Error ? error : new Error(String(error)))

const openOnce = (
  context: TerminalActionContext,
  input: TerminalOpenInput,
  options: TerminalOpenOptions,
) =>
  Effect.promise(async () => {
    if (context.isClosing()) return CLOSED_SNAPSHOT
    const { runtime } = context
    const key = terminalKeyOf(input.ownerKey, input.terminalId)
    // Checked before the record is read, so no other open changes it between the two.
    const cwd = await validateTerminalCwd(input.cwd)
    const record = runtime.records.get(key)
    const cwdExists = cwd !== null
    const persistedForNew = record === undefined ? await runtime.history.read(key) : ''
    const decide = input.attachOnly === true ? decideTerminalAttach : decideTerminalOpen
    const decision = decide(record, input, cwdExists, persistedForNew)
    refuseRefusedShellStart(decision, options)
    if (decision.kind === 'ended') return endedSnapshot(record, decision.persisted)
    if (record === undefined && cwd !== null) {
      await runtime.history.registerWorkingDirectory(key, cwd)
    }
    const snapshot = await applyOpenDecision(context, input, record, decision, cwd)
    const current = runtime.records.get(key)
    if (current !== undefined && snapshot.running) {
      runtime.reconcileOutputSnapshot(current, snapshot.outputGeneration, snapshot.outputBytes)
    }
    return snapshot
  })

export async function resetPersistedHistory(runtime: TerminalRuntime, key: TerminalKey) {
  await Promise.resolve(runtime.history.truncate(key))
  await runtime.history.flush(key)
}

function reuseLiveTerminal(record: TerminalRecord | undefined, input: TerminalOpenInput) {
  if (!record?.live) return CLOSED_SNAPSHOT
  try {
    record.live.pty.resize(input.cols, input.rows)
  } catch (error) {
    logger.debug('Terminal resize on re-open ignored', {
      error: error instanceof Error ? error.message : String(error),
    })
  }
  return runningSnapshot(record, liveReplay(record))
}

function reuseSpawningTerminal(record: TerminalRecord | undefined) {
  if (record === undefined) return CLOSED_SNAPSHOT
  return runningSnapshot(record, liveReplay(record))
}

type TerminalOpenDecision = ReturnType<typeof decideTerminalOpen>

function createTerminalRecord(
  context: TerminalActionContext,
  input: TerminalOpenInput,
  decision: Extract<TerminalOpenDecision, { readonly kind: 'create' }>,
  validatedCwd: string | null,
) {
  const created = context.runtime.makeRecord(input, validatedCwd ?? input.cwd)
  context.runtime.records.set(created.key, created)
  const persisted = coldTerminalReplay(decision.persisted)
  created.scrollback.append(persisted)
  if (decision.persisted.length > 0) {
    context.runtime.history.append(created.key, savedColdReplaySessionBoundary(decision.persisted))
  }
  adoptPreOpenInput(context, created)
  context.runtime.spawn(created, input.cols, input.rows)
  return runningSnapshot(created, persisted)
}

async function restartExistingTerminal(
  runtime: TerminalRuntime,
  record: TerminalRecord,
  input: TerminalOpenInput,
) {
  if (!(await runtime.killLive(record))) throw new Error('Terminal process could not be stopped.')
  await requireDetachedOutputDrain(runtime, [record])
  const previous = record.scrollback.toString()
  const replay = coldTerminalReplay(previous)
  record.scrollback.reset()
  record.scrollback.append(replay)
  if (previous.length > 0) {
    runtime.history.append(record.key, savedColdReplaySessionBoundary(previous))
  }
  runtime.spawn(record, input.cols, input.rows)
  return runningSnapshot(record, replay)
}

async function applyOpenDecision(
  context: TerminalActionContext,
  input: TerminalOpenInput,
  record: TerminalRecord | undefined,
  decision: TerminalOpenDecision,
  cwd: string | null,
) {
  const { runtime } = context
  if (decision.kind === 'cwd-missing') {
    // `live === null` can still mean an asynchronous spawn is settling. Always
    // route an existing record through bounded shutdown so a context change to
    // a vanished path cannot let the old shell appear after this snapshot.
    if (record !== undefined && !(await runtime.killLive(record))) {
      throw new Error('Terminal process could not be stopped.')
    }
    if (record !== undefined) await requireDetachedOutputDrain(runtime, [record])
    return missingCwdSnapshot(record, decision)
  }
  if (decision.kind === 'reuse') return reuseLiveTerminal(record, input)
  if (decision.kind === 'reuse-spawning') return reuseSpawningTerminal(record)
  if (decision.kind === 'create') return createTerminalRecord(context, input, decision, cwd)
  if (record === undefined) return CLOSED_SNAPSHOT
  if (decision.kind === 'context-change' || record.cwd !== input.cwd) {
    return respawnForChangedContext(runtime, record, input, cwd)
  }
  return restartExistingTerminal(runtime, record, input)
}

async function respawnForChangedContext(
  runtime: TerminalRuntime,
  record: TerminalRecord,
  input: TerminalOpenInput,
  validatedCwd: string | null,
) {
  if (!(await runtime.killLive(record))) throw new Error('Terminal process could not be stopped.')
  await requireDetachedOutputDrain(runtime, [record])
  runtime.prepareProjectActionForRestart(record)
  await resetPersistedHistory(runtime, record.key)
  record.closed = false
  record.cwd = validatedCwd ?? record.cwd
  await runtime.history.registerWorkingDirectory(record.key, record.cwd)
  if (input.env !== undefined) record.env = normalizeTerminalEnvironment(input.env)
  record.scrollback.reset()
  record.sanitizer = createTerminalHistorySanitizer()
  record.outputBytes = 0
  runtime.discardPendingOutput(record.key)
  runtime.spawn(record, input.cols, input.rows)
  return runningSnapshot(record, '')
}

async function requireDetachedOutputDrain(
  runtime: TerminalRuntime,
  records: readonly TerminalRecord[],
) {
  if (await runtime.shutdownDetachedProcesses(records)) return
  throw new Error('Terminal output and native resources did not finish draining.')
}
