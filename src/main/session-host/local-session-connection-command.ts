import type { LocalSessionClientFrame } from '@shared/types/local-session-client-frame'
import type { LocalSessionAdmissionGate } from './local-session-admission-gate'
import {
  type ActiveLocalSessionCommand,
  isSelfProfileCredentialMutation,
} from './local-session-command-admission'
import { executeLocalSessionCommandFrame } from './local-session-command-frame'
import type { LocalSessionEventCursorProjection } from './local-session-event-cursor-projection'
import { describeLocalSessionCommand } from './local-session-inflight-commands'
import type { LocalSessionOutboundWriter } from './local-session-outbound-writer'
import type {
  AuthenticatedLocalSessionCaller,
  LocalSessionServerDependencies,
} from './local-session-server'

/**
 * Ordinary command replies are written bounded by this so normal replies skip the 72 MiB
 * reservation and global encoder turn; larger replies discard their unreserved buffer and wait
 * for room under `encoderTurn`.
 */
const COMMAND_RESPONSE_MAX_BYTES = 1024 * 1024

/**
 * Known large Session UI reads skip `maxBytes` and go straight to `encoderTurn` so they never
 * speculatively encode outside the reserved turn.
 */
const UNBOUNDED_COMMAND_RESPONSE_LABELS = new Set([
  'host-ui-v1:sessions:get-detail',
  'host-ui-v1:sessions:get-workspace',
  'host-ui-v1:sessions:get-tree',
])

/**
 * Runs one `command` frame of a connection once its admission gate lets readers in, tracking it
 * so a profile fence or a disconnect can abort it.
 */
export async function runLocalSessionConnectionCommand(input: {
  readonly frame: Extract<LocalSessionClientFrame, { kind: 'command' }>
  readonly dependencies: LocalSessionServerDependencies
  readonly admission: LocalSessionAdmissionGate
  readonly cursorProjection: LocalSessionEventCursorProjection
  readonly outbound: LocalSessionOutboundWriter
  readonly commandControllers: Map<string, ActiveLocalSessionCommand>
  readonly caller: () => AuthenticatedLocalSessionCaller | null
  readonly negotiatedRevision: () => number | null
  readonly closed: () => boolean
}) {
  const { frame, dependencies, admission, cursorProjection } = input
  if (!input.caller() || input.negotiatedRevision() === null) return
  const controller = new AbortController()
  const activeCommand = { controller, abortOnProfileFence: false }
  input.commandControllers.set(frame.requestId, activeCommand)
  const commandLabel = describeLocalSessionCommand(frame.payload)
  const untrack = dependencies.inflightCommands?.track(frame.payload)
  try {
    while (!input.closed()) {
      await admission.waitUntilReady()
      const releaseGateReader = admission.acquireReader(input.closed())
      if (!releaseGateReader) continue
      activeCommand.abortOnProfileFence = true
      const releaseAdmissionReader = () => {
        activeCommand.abortOnProfileFence = false
        releaseGateReader()
      }
      const caller = input.caller()
      const negotiatedRevision = input.negotiatedRevision()
      if (!caller || negotiatedRevision === null) {
        releaseAdmissionReader()
        return
      }
      const selfCredentialMutation = isSelfProfileCredentialMutation({
        caller,
        frame,
        negotiatedRevision,
      })
      if (selfCredentialMutation) releaseAdmissionReader()
      try {
        await executeLocalSessionCommandFrame({
          frame,
          caller,
          negotiatedRevision,
          dependencies,
          eventCursor: cursorProjection.expose(caller, dependencies.eventHub.cursor()),
          resolveEventCursor: (cursor) => cursorProjection.resolve(caller, cursor),
          exposeEventCursor: (cursor) => cursorProjection.expose(caller, cursor),
          signal: controller.signal,
          send: (response) =>
            input.outbound.send(response, {
              ...(UNBOUNDED_COMMAND_RESPONSE_LABELS.has(commandLabel)
                ? {}
                : { maxBytes: COMMAND_RESPONSE_MAX_BYTES }),
              label: commandLabel,
            }),
          ...(!selfCredentialMutation ? { releaseAdmissionReader } : {}),
        })
      } finally {
        releaseAdmissionReader()
      }
      return
    }
  } finally {
    untrack?.()
    input.commandControllers.delete(frame.requestId)
  }
}
