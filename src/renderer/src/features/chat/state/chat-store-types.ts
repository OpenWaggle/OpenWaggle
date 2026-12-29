import type { AgentAuthorizationMode } from '@shared/types/agent-authorization'
import type { SessionId } from '@shared/types/brand'
import type { SessionDeletionResult } from '@shared/types/chat-folder'
import type { SupportedModelId } from '@shared/types/llm'
import type {
  SessionDeleteRequestOptions,
  SessionDetail,
  SessionSummary,
  SessionWorktreePlan,
} from '@shared/types/session'
import type { ThinkingLevel } from '@shared/types/settings'

export interface DraftSessionState {
  /** The draft's project; with none it is a new Chat, which belongs to no project (ADR 0076). */
  readonly projectPath: string | null
  readonly selectedModel?: SupportedModelId
  readonly isMaterializing?: boolean
}

export interface ChatState {
  sessions: SessionSummary[]
  sessionById: Map<SessionId, SessionDetail>
  missingSessionIds: ReadonlySet<SessionId>
  draftSession: DraftSessionState | null
  activeSessionId: SessionId | null
  activeSession: SessionDetail | null
  error: string | null

  loadSessions: () => Promise<void>
  /** `thinkingLevel` is the level the new Session starts at; Pi's global default when omitted. */
  createSession: (
    projectPath: string,
    worktreePlan?: SessionWorktreePlan,
    thinkingLevel?: ThinkingLevel,
    options?: { readonly activate?: boolean },
  ) => Promise<SessionId>
  startDraftSession: (projectPath?: string | null) => void
  /** Opens an empty Chat that asks for no project folder (ADR 0076). */
  startDraftChat: () => void
  /** Creates the Chat draft's Chat, its folder named from its first message. */
  createChat: (firstMessage: string, thinkingLevel?: ThinkingLevel) => Promise<SessionId>
  /**
   * Picks the upcoming Session's model. With no Session or draft open it starts the draft for
   * `projectPath`, so the pick never becomes a default (ADR 0074).
   */
  setDraftSelectedModel: (model: SupportedModelId, projectPath?: string | null) => void
  setActiveSessionId: (id: SessionId | null) => void
  setActiveSession: (id: SessionId | null) => void
  refreshSession: (id: SessionId) => Promise<void>
  /**
   * Reads a Session's detail into the cache before it is opened, sharing the read with an open
   * that starts meanwhile. Never changes the active Session or anything shown.
   */
  prefetchSessionDetail: (id: SessionId) => void
  /** `null` clears the session override so the session inherits again. */
  setSessionAuthorizationMode: (
    id: SessionId,
    authorizationMode: AgentAuthorizationMode | null,
  ) => Promise<void>
  /**
   * Switches the model the Session's next Run uses. A Run that is already streaming keeps its model;
   * the pick is durable at once and applies to the next prompt, including queued follow-ups.
   */
  setSessionModel: (id: SessionId, model: SupportedModelId) => Promise<void>
  upsertSession: (session: SessionDetail) => void
  /**
   * Deletes the Session, with the Workers under it, and says which Chat folders stayed; with
   * `deleteSavedNotes`, the notes it saved too (#622).
   */
  deleteSession: (
    id: SessionId,
    options?: Pick<SessionDeleteRequestOptions, 'deleteSavedNotes'>,
  ) => Promise<SessionDeletionResult>
  /** Patch the title locally without reloading, so an optimistic rename can be reverted. */
  applySessionTitle: (id: SessionId, title: string) => void
  /** Apply a committed title, then refresh the Session catalog from the Host. */
  updateSessionTitle: (id: SessionId, title: string) => void
  clearError: () => void
}

export type ChatActions = Omit<
  ChatState,
  | 'sessions'
  | 'sessionById'
  | 'missingSessionIds'
  | 'draftSession'
  | 'activeSessionId'
  | 'activeSession'
  | 'error'
>
