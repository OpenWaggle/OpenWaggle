import type { SchemaType } from '@shared/schema'
import type { sessionHostEventCursorSchema } from '@shared/schemas/session-host-event-cursor'
import type { OAuthFlowStatus } from './auth'
import type { ChangeRequestsChangedEvent } from './change-request-page'
import type { RunMode, WorktreeLaunchProgress } from './background-run'
import type { SupportedModelId } from './brand'
import type { DesktopNotification } from './desktop-notification'
import type {
  SessionExportOperationStatus,
  SessionExportProgress,
} from './session-export-operation'
import type { ParallelWaggleGroupEvent } from './parallel-waggle'
import type { SemanticDiscoveryReadiness } from './session-query'
import type { ThinkingLevel } from './settings'
import type { AgentTransportEvent } from './stream'
import type { GitActionProgressEvent } from './vcs'
import type { WaggleStreamMetadata, WaggleTurnEvent } from './waggle'

export type SessionRunTerminalStatus =
  | 'completed'
  | 'failed'
  | 'interrupted'
  | 'interrupted-by-interaction-timeout'

export type SessionHostEventCursor = SchemaType<typeof sessionHostEventCursorSchema>

/** Why the Host asks a client to open a URL. */
export type ClientRequestPurpose = 'provider-sign-in' | 'mcp-sign-in'

/**
 * Something the Session Host asks a connected desktop app to do, because only a client can
 * (ADR 0079). Revision 35 has one kind: opening a URL in the person's browser. A client handles a
 * `requestId` once and ignores a request after `expiresAt` (epoch milliseconds), since the event
 * stream replays recent events when a client subscribes again.
 */
export interface ClientOpenUrlRequest {
  readonly requestId: string
  readonly kind: 'open-url'
  readonly url: string
  readonly purpose: ClientRequestPurpose
  readonly expiresAt: number
}

export type SessionHostEventPayload =
  | {
      readonly kind: 'session-transport'
      readonly sessionId: string
      readonly event: AgentTransportEvent
    }
  | {
      readonly kind: 'session-worktree-launch'
      readonly sessionId: string
      readonly model: SupportedModelId
      readonly mode: RunMode
      readonly event:
        | { readonly type: 'progress'; readonly progress: WorktreeLaunchProgress }
        | { readonly type: 'failure'; readonly errorMessage: string }
    }
  | {
      readonly kind: 'session-state-changed'
      readonly sessionId: string
      readonly stateRevision: number
      readonly operation: string
      /** For `run-settled` and `follow-up-started`: the Run that settled. */
      readonly runId?: string
      readonly terminalStatus?: SessionRunTerminalStatus
      /**
       * The Run failed after its terminal event reported a clean end (it could not be saved). Only
       * the classification code: messages stay on the transport, which needs `sessions:read`.
       */
      readonly failureCode?: string
      /** The Run was a Hive wake: no prompt of the user's started it, so none is retried. */
      readonly hiveWake?: true
    }
  | {
      readonly kind: 'session-waggle-transport'
      readonly sessionId: string
      readonly event: AgentTransportEvent
      readonly meta: WaggleStreamMetadata
    }
  | {
      readonly kind: 'session-waggle-turn'
      readonly sessionId: string
      readonly event: WaggleTurnEvent
    }
  | {
      readonly kind: 'session-list-changed'
      readonly sessionId: string
      readonly change: 'created' | 'updated' | 'archived' | 'unarchived' | 'deleted'
      /**
       * Only the Session's catalog entry changed (a pin or its read receipt), not its transcript
       * or tree: windows refresh the entry and need not read the Session again.
       */
      readonly catalogOnly?: true
    }
  | {
      readonly kind: 'semantic-discovery-readiness-changed'
      readonly readiness: SemanticDiscoveryReadiness
    }
  | {
      /**
       * Pi's global default thinking level changed (the desktop user picked a level), so every
       * window's draft picker shows where the next new Session starts.
       */
      readonly kind: 'default-thinking-level-changed'
      readonly level: ThinkingLevel
    }
  | {
      /**
       * The provider refused a Title model (access, sign-in, or a model the account cannot use).
       * Background titles use the Session's own model until `retryAt`; sent once per model (#357).
       */
      readonly kind: 'session-title-model-refused'
      readonly model: string
      readonly reason: string
      readonly retryAt: number
    }
  | {
      /**
       * Deleting a Session kept its worktree folder because the Session's project folder no
       * longer exists (#634). Startup recovery holds it too, for the next window to claim through
       * `sessions:claim-kept-worktree-notices`, since none is subscribed while recovery runs.
       */
      readonly kind: 'session-deletion-kept-worktree'
      readonly deletedSessionId: string
      readonly worktreePath: string
    }
  | {
      /**
       * The Session Host decided a Desktop notification is due (ADR 0062). It replaces the
       * notification standing under the same `id`; `presentedBy` says whether the desktop app
       * shows it or the Host already did.
       */
      readonly kind: 'desktop-notification-shown'
      readonly notification: DesktopNotification
    }
  | {
      /** The situation ended (answered, read, archived): the notification under `id` goes. */
      readonly kind: 'desktop-notification-withdrawn'
      readonly notificationId: string
      readonly revision: number
    }
  | {
      /** The Host asks a connected desktop app to act for it, such as opening a sign-in page. */
      readonly kind: 'client-request'
      readonly request: ClientOpenUrlRequest
    }
  | {
      /** A provider sign-in the Host runs changed state; every window's Settings shows it. */
      readonly kind: 'provider-sign-in-status'
      readonly status: OAuthFlowStatus
    }
  | {
      /** A stacked git action moved on; the window that started `operationId` shows it. */
      readonly kind: 'git-operation-progress'
      readonly operationId: string
      readonly workingPath: string
      readonly progress: GitActionProgressEvent
    }
  | {
      /**
       * The Session Host's warm worktree inventory or Reclaimable space cache changed. Open
       * Settings > Worktrees pages re-read the warm snapshot; closed pages do no work.
       */
      readonly kind: 'worktree-inventory-changed'
      readonly revision: number
    }
  | {
      /**
       * The Memory providers or their notes changed outside a person's own action in Settings: an
       * extension registered or removed a provider, or called `sdk.memory.notifyChanged` (ADR 0097).
       * Settings > Memory reads its providers and notes again; an open Session sees the new notes
       * at its next Run or search.
       */
      readonly kind: 'memory-providers-changed'
      readonly change: 'registered' | 'unregistered' | 'notes-changed'
      readonly providerKey?: string
    }
  | {
      /**
       * A Session's linked change requests changed: one was linked or unlinked, or the Host read a
       * new snapshot of one. Windows read the Session's links again (glossary: Linked change
       * request). It names no request, so a caller that may discover the Session may see it.
       */
      readonly kind: 'session-change-requests-changed'
      readonly sessionId: string
    }
  | ChangeRequestsChangedEvent
  | {
      /**
       * A Parallel Waggle group changed (ADR 0100): the Host publishes its whole summary on every
       * change of a member, of the rolled-up status or of a diff stat, and says when a group is
       * gone. A group spans Sessions, so the event is sessionless.
       */
      readonly kind: 'parallel-waggle-group-changed'
      readonly event: ParallelWaggleGroupEvent
    }
  | {
      readonly kind: 'session-export-changed'
      readonly sessionId: string
      readonly exportOperationId: string
      readonly status: SessionExportOperationStatus
      readonly progress: SessionExportProgress
    }

/** Host events about the app rather than one Session; only unscoped desktop callers see them. */
export type SessionlessHostEventPayload = Extract<
  SessionHostEventPayload,
  {
    readonly kind:
      | 'semantic-discovery-readiness-changed'
      | 'default-thinking-level-changed'
      | 'session-title-model-refused'
      | 'session-deletion-kept-worktree'
      | 'desktop-notification-shown'
      | 'desktop-notification-withdrawn'
      | 'client-request'
      | 'provider-sign-in-status'
      | 'git-operation-progress'
      | 'worktree-inventory-changed'
      | 'memory-providers-changed'
      | 'parallel-waggle-group-changed'
      | 'change-requests-changed'
  }
>

const sessionlessHostEventKinds: ReadonlySet<string> = new Set([
  'semantic-discovery-readiness-changed',
  'default-thinking-level-changed',
  'session-title-model-refused',
  'session-deletion-kept-worktree',
  'desktop-notification-shown',
  'desktop-notification-withdrawn',
  'client-request',
  'provider-sign-in-status',
  'git-operation-progress',
  'worktree-inventory-changed',
  'memory-providers-changed',
  'parallel-waggle-group-changed',
  'change-requests-changed',
] satisfies readonly SessionlessHostEventPayload['kind'][])

export function isSessionlessHostEvent(
  payload: SessionHostEventPayload,
): payload is SessionlessHostEventPayload {
  return sessionlessHostEventKinds.has(payload.kind)
}

/** The caller the desktop app authenticates as. */
const DESKTOP_APP_CALLER_ID = 'gui:local-user'

/**
 * Sessionless events only the desktop app receives (ADR 0079), not `openwaggle hive watch`: sign-in
 * links, device codes, open-URL requests, machine progress, Memory provider changes, the absolute
 * path of a worktree a Session deletion kept (#634), a Parallel Waggle group's project folder
 * and replies (ADR 0100), and the change requests the person's credential reads (ADR 0108). The one list event admission and
 * authorization both read; adding a kind is a foundation change.
 */
export const DESKTOP_ONLY_SESSIONLESS_HOST_EVENT_KINDS = [
  'client-request',
  'provider-sign-in-status',
  'git-operation-progress',
  'memory-providers-changed',
  'session-deletion-kept-worktree',
  'worktree-inventory-changed',
  'parallel-waggle-group-changed',
  'change-requests-changed',
] as const satisfies readonly SessionlessHostEventPayload['kind'][]

const desktopOnlyKinds: ReadonlySet<string> = new Set(DESKTOP_ONLY_SESSIONLESS_HOST_EVENT_KINDS)

/**
 * Whether a caller receives a sessionless event: a desktop-only kind reaches the desktop app
 * alone, and every other one reaches any caller without profile authority.
 */
export function receivesSessionlessHostEvent(
  caller: { readonly callerId: string; readonly profileAuthority?: unknown },
  payload: SessionlessHostEventPayload,
) {
  if (caller.profileAuthority) return false
  return !desktopOnlyKinds.has(payload.kind) || caller.callerId === DESKTOP_APP_CALLER_ID
}

export interface SessionHostEventEnvelope {
  readonly cursor: SessionHostEventCursor
  readonly timestamp: number
  readonly payload: SessionHostEventPayload
}

export type SessionHostEventResyncReason =
  | 'host-restarted'
  | 'cursor-expired'
  | 'cursor-ahead'
  | 'slow-consumer'

export type SessionHostEventReplayResult =
  | {
      readonly status: 'ready'
      readonly events: readonly SessionHostEventEnvelope[]
      readonly cursor: SessionHostEventCursor
    }
  | {
      readonly status: 'resync-required'
      readonly reason: SessionHostEventResyncReason
      readonly cursor: SessionHostEventCursor
    }

export type SessionHostEventDelivery =
  | { readonly status: 'event'; readonly event: SessionHostEventEnvelope }
  | { readonly status: 'cursor-advanced'; readonly cursor: SessionHostEventCursor }
  | {
      readonly status: 'resync-required'
      readonly reason: SessionHostEventResyncReason
      readonly cursor: SessionHostEventCursor
    }
  | { readonly status: 'closed' }
