import { Context, type Effect } from 'effect'
import type { SessionControlRepositoryError } from '../errors'

/** Why a Chat was not moved; each is a Session Host refusal code (ADR 0063). */
export type ChatProjectMoveRefusalCode =
  | 'session_not_found'
  | 'session_not_idle'
  | 'session_not_a_chat'
  | 'chat_worker_not_movable'

export type ChatProjectMoveOutcome =
  | { readonly status: 'moved' }
  | { readonly status: 'refused'; readonly code: ChatProjectMoveRefusalCode }

export interface ChatProjectMoveRepositoryShape {
  /** Whether OpenWaggle's catalog holds a Session or a Workspace in `projectPath`. */
  readonly projectHasSessions: (
    projectPath: string,
  ) => Effect.Effect<boolean, SessionControlRepositoryError>
  /**
   * Moves an idle Chat that owns its Chat folder to the opened checkout of `projectPath`, in one
   * transaction (ADR 0076): its binding, its project and the record of the move. Nothing else
   * moves, so its Workers keep the Chat folder.
   */
  readonly move: (input: {
    readonly sessionId: string
    readonly projectPath: string
    readonly now: number
  }) => Effect.Effect<ChatProjectMoveOutcome, SessionControlRepositoryError>
}

export class ChatProjectMoveRepository extends Context.Service<
  ChatProjectMoveRepository,
  ChatProjectMoveRepositoryShape
>()('@openwaggle/ChatProjectMoveRepository') {}
