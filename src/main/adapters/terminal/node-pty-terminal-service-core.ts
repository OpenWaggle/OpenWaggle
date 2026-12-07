import type {
  TerminalActivitySnapshot,
  TerminalAttachResult,
  TerminalKey,
} from '@shared/types/terminal'
import { terminalKeyOf } from '@shared/types/terminal'
import * as Effect from 'effect/Effect'
import { appLifecycle } from '../../desktop-shell/app-lifecycle'
import type { TerminalEventSinkShape } from '../../ports/terminal-event-sink'
import type { TerminalRootRecord } from '../../ports/terminal-ownership-journal'
import type { TerminalServiceShape } from '../../ports/terminal-service'
import {
  makeTerminalActivitySnapshotPublisher,
  terminalEventCanChangeActivitySummary,
} from './terminal-activity-snapshot'
import { makeTerminalAttachmentTracker } from './terminal-attachment-tracker'
import { terminalHistoryDirectory } from './terminal-history-directory'
import { makeTerminalHistoryStore } from './terminal-history-store'
import { makeTerminalInactiveRecordRetention } from './terminal-inactive-record-retention'
import type { PendingTerminalInput } from './terminal-input-idempotency'
import { resolveTerminalAlias } from './terminal-key-aliases'
import { makeTerminalOperationQueue } from './terminal-operation-queue'
import {
  makeTerminalProcessInspector,
  type TerminalProcessInspector,
} from './terminal-process-inspector'
import { makePtyRunner } from './terminal-pty-runner'
import { hasLiveTerminalRecords, makeTerminalRootTracker } from './terminal-ownership-roots'
import type { TerminalRecord } from './terminal-records'
import { makeTerminalRuntime } from './terminal-runtime'
import type { TerminalActionContext } from './terminal-service-actions'
import {
  disposeTerminalResources,
  startTerminalActivityInspection,
} from './terminal-service-coordination'
import { makeTerminalServiceFacade } from './terminal-service-facade'

const FALLBACK_APP_VERSION = '0.0.0'

function getAppVersion() {
  try {
    const version = appLifecycle.version()
    return version.length > 0 ? version : FALLBACK_APP_VERSION
  } catch {
    return FALLBACK_APP_VERSION
  }
}

export interface NodePtyTerminalServiceOptions {
  readonly logsDir: string
  readonly appVersion: string
  readonly onRecordChanged?: (snapshot: TerminalActivitySnapshot) => void
  /** The first activity revision; a Host that restarted starts above the one before it. */
  readonly initialActivityRevision?: number
  /** The shells this service owns changed: what it must record so a later Host finds them. */
  readonly onRootsChanged?: (roots: readonly TerminalRootRecord[]) => void
  readonly maxInactiveRecords?: number
  readonly maxInactiveScrollbackBytes?: number
}

export interface TerminalServiceInternals {
  readonly records: Map<string, TerminalRecord>
  readonly history: ReturnType<typeof makeTerminalHistoryStore>
  readonly flushOutputs: () => void
  readonly dispose: () => Promise<void>
}

function inspectorTargets(record: TerminalRecord) {
  if (record.live === null || record.termination !== null) return []
  return [
    {
      key: record.key,
      pid: record.live.pid,
      tty: record.live.tty,
      ttyIdentity: record.live.ttyIdentity,
      processIdentity: record.live.processIdentity,
    },
  ]
}

export function makeNodePtyTerminalService(
  sink: TerminalEventSinkShape,
  options: NodePtyTerminalServiceOptions,
) {
  const history = makeTerminalHistoryStore(options.logsDir)
  const inspector: TerminalProcessInspector = makeTerminalProcessInspector()
  const runner = makePtyRunner({ appVersion: options.appVersion })
  const inFlightOpens = new Map<TerminalKey, Promise<TerminalAttachResult>>()
  const operationQueue = makeTerminalOperationQueue()
  const pendingInputByKey = new Map<TerminalKey, PendingTerminalInput>()
  const terminalKeyAliases = new Map<TerminalKey, TerminalKey>()
  const attachments = makeTerminalAttachmentTracker()
  let closing = false
  let retention: ReturnType<typeof makeTerminalInactiveRecordRetention> | null = null
  const activityPublisher = makeTerminalActivitySnapshotPublisher(
    () => runtime.records.values(),
    options.onRecordChanged,
    options.initialActivityRevision,
  )
  const syncJournal = makeTerminalRootTracker(() => runtime, options.onRootsChanged)
  const notifyRecordChanged = () => {
    activityPublisher.notify()
    syncJournal()
  }

  const resolveAlias = (requestedKey: TerminalKey) =>
    resolveTerminalAlias(terminalKeyAliases, requestedKey)

  const acknowledgeCurrentOutput = (key: TerminalKey) => {
    const record = runtime.records.get(resolveAlias(key))
    const event = record?.inFlightOutput?.event
    if (record === undefined || event === undefined) return
    runtime.acknowledgeOutput(record, event.outputGeneration, event.endOffset)
  }

  const refreshInspectorTargets = () => {
    inspector.setTargets([...runtime.records.values()].flatMap(inspectorTargets))
    notifyRecordChanged()
  }

  const runtime = makeTerminalRuntime({
    runner,
    history,
    emit: (payload) => {
      const key = terminalKeyOf(payload.ownerKey, payload.terminalId)
      const capturedAttachment = attachments.capture(key)
      const delivered = Effect.runPromise(sink.emit(payload))
        .catch(() => 0)
        .then((count) => {
          if (count === 0 && attachments.orphanIfUnchanged(key, capturedAttachment)) {
            retention?.prune()
          }
          return count
        })
      // Output is the terminal hot path and cannot change child-process
      // metadata. Lifecycle/readiness/inspector events are infrequent and
      // still reconcile record creation, activity, exit, and removal.
      if (terminalEventCanChangeActivitySummary(payload.event)) notifyRecordChanged()
      return delivered
    },
    onLivePidsChanged: refreshInspectorTargets,
    onRecordActive: (record) => retention?.markActive(record),
    onRecordInactive: (record) => retention?.markInactive(record),
    onOutputDrained: () => retention?.outputDrained(),
    onRecordMetadataChanged: () => notifyRecordChanged(),
  })

  retention = makeTerminalInactiveRecordRetention({
    runtime,
    attachments,
    aliases: terminalKeyAliases,
    pendingInputByKey,
    onRecordsChanged: refreshInspectorTargets,
    ...(options.maxInactiveRecords === undefined ? {} : { maxRecords: options.maxInactiveRecords }),
    ...(options.maxInactiveScrollbackBytes === undefined
      ? {}
      : { maxScrollbackBytes: options.maxInactiveScrollbackBytes }),
  })

  const context: TerminalActionContext = {
    runtime,
    isClosing: () => closing,
    inFlightOpens,
    operationQueue,
    pendingInputByKey,
    terminalKeyAliases,
    moveAttachments: async (fromKey, toKey) => {
      await Effect.runPromise(sink.move(fromKey, toKey))
      attachments.move(fromKey, toKey)
    },
    onRecordsRekeyed: refreshInspectorTargets,
  }

  startTerminalActivityInspection(inspector, runtime)

  const dispose = () => {
    closing = true
    return disposeTerminalResources(
      context,
      terminalKeyAliases,
      notifyRecordChanged,
      inspector,
    ).finally(() => attachments.clear())
  }

  const facade = makeTerminalServiceFacade({
    sink,
    context,
    attachments,
    resolveAlias,
    acknowledgeCurrentOutput,
    pruneInactive: () => retention?.prune(),
    getActivitySnapshot: activityPublisher.getSnapshot,
    notifyRecordChanged,
    hasLiveTerminals: () => hasLiveTerminalRecords(runtime),
  })
  const service: TerminalServiceShape & TerminalServiceInternals = {
    records: runtime.records,
    history,
    flushOutputs: runtime.flushOutputs,
    dispose,
    ...facade,
  }

  return service
}

/**
 * The Session Host's PTY service, with its history in the app's terminal history directory. The
 * Host loads this module on the first call that needs a terminal (ADR 0079).
 */
export function createHostTerminalService(
  sink: TerminalEventSinkShape,
  options: Pick<
    NodePtyTerminalServiceOptions,
    'initialActivityRevision' | 'onRecordChanged' | 'onRootsChanged'
  >,
) {
  return makeNodePtyTerminalService(sink, {
    logsDir: terminalHistoryDirectory(),
    // Electron always supplies getVersion in production. The defensive fallback keeps the
    // service usable in Node-only test harnesses and degraded startup environments.
    appVersion: getAppVersion(),
    ...options,
  })
}
