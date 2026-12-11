import type { SchemaType } from '@shared/schema'
import type {
  mainWindowNavigationRequestSchema,
  sessionDraftFollowUpEditSchema,
  sessionDraftHandoverSchema,
  sessionDraftPreviewSchema,
  sessionDraftSchema,
  sessionOpenRevealSchema,
  sessionPopOutCloseRequestSchema,
  sessionPopOutDraftSyncSchema,
  sessionPopOutOpenRequestSchema,
  sessionPopOutReturnRequestSchema,
  sessionPopOutSessionRequestSchema,
  sessionPopOutTakeReturnedDraftsSchema,
} from '@shared/schemas/session-pop-out'
import type { SessionId } from './brand'

/**
 * The Session pop-out (`docs/specs/session-pop-out.md`): at most one Session shows in a small
 * window of its own instead of the main window. `sessionId` is `null` while none is popped out.
 */
export interface SessionPopOutState {
  readonly sessionId: SessionId | null
}

export type SessionPopOutOpenRequest = SchemaType<typeof sessionPopOutOpenRequestSchema>
export type SessionPopOutReturnRequest = SchemaType<typeof sessionPopOutReturnRequestSchema>
export type SessionPopOutSessionRequest = SchemaType<typeof sessionPopOutSessionRequestSchema>
export type SessionPopOutCloseRequest = SchemaType<typeof sessionPopOutCloseRequestSchema>
export type SessionOpenReveal = SchemaType<typeof sessionOpenRevealSchema>
export type SessionPopOutDraftSync = SchemaType<typeof sessionPopOutDraftSyncSchema>
export type SessionPopOutTakeReturnedDrafts = SchemaType<
  typeof sessionPopOutTakeReturnedDraftsSchema
>
export type MainWindowNavigationRequest = SchemaType<typeof mainWindowNavigationRequestSchema>
export type SessionDraft = SchemaType<typeof sessionDraftSchema>
export type SessionDraftFollowUpEdit = SchemaType<typeof sessionDraftFollowUpEditSchema>
export type SessionDraftPreview = SchemaType<typeof sessionDraftPreviewSchema>
export type SessionDraftHandover = SchemaType<typeof sessionDraftHandoverSchema>

/**
 * The controller asks the closing pop-out for its drafts once more; with `discard` its Session was
 * archived or deleted, and the pop-out drops them, attachments included, instead.
 */
export interface SessionPopOutDraftsRequest {
  readonly sessionId: SessionId
  readonly discard: boolean
}

/**
 * Drafts that came back from a closed pop-out, for the main window to take. `sessionRemoved`: the
 * Session was deleted elsewhere while popped out, so their text goes to New session, as the main
 * window carries the draft of a Session the Host removed (decision 20).
 */
export interface ReturnedSessionDrafts {
  readonly sessionId: SessionId
  /** Which return of the Session this is; the main window names it once it filed the drafts. */
  readonly returnId: number
  readonly handover: SessionDraftHandover
  readonly sessionRemoved?: true
}
