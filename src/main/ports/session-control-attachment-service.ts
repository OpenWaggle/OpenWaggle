import type { HydratedAttachment, PreparedAttachment } from '@shared/types/agent'
import { Context, type Effect } from 'effect'
import type { AttachmentPreparationEntry } from '../utils/attachment-preparation'

export interface SessionControlAttachmentServiceShape {
  readonly prepare: (input: {
    readonly baseDirectory: string
    readonly entries: readonly AttachmentPreparationEntry[]
    readonly ownerCallerId: string
    readonly requestId: string
    readonly allowedRoots?: readonly string[]
    /**
     * For a Chat (ADR 0076): a type the reader refuses is kept as a `file`, which the agent gets
     * only as its copy in the Chat folder, instead of being refused.
     */
    readonly forChat?: boolean
  }) => Effect.Effect<readonly PreparedAttachment[], Error>
  readonly bind: (input: {
    readonly attachmentIds: readonly string[]
    readonly sessionId: string
    readonly ownerCallerId: string
  }) => Effect.Effect<void, Error>
  /** Remove bound blobs that are no longer referenced by an active Run or queued Follow-up. */
  readonly cleanupUnreferenced: (input: {
    readonly sessionId: string
  }) => Effect.Effect<void, Error>
  /**
   * The bound attachments a Run delivers to `sessionId`, with their bytes. In a Chat each one is
   * copied into the Chat folder; in a project Session copy-only `file` attachments are copied into
   * the Session's attachment folder under `userData`, and `copiedPath` says where (ADR 0076
   * amendment).
   */
  readonly resolve: (input: {
    readonly attachmentIds: readonly string[]
    readonly sessionId: string
    readonly ownerCallerId: string
  }) => Effect.Effect<readonly HydratedAttachment[], Error>
  /**
   * Refuses, with the quota's own message, `additionalBytes` of new attachment source (as
   * base64) that would not fit the caller's unbound or the global quota. A large pasted image is
   * checked before its first part is sent (ADR 0079).
   */
  readonly assertCapacity: (input: {
    readonly ownerCallerId: string
    readonly additionalBytes: number
    readonly additionalStagedBytes?: number
  }) => Effect.Effect<void, Error>
  /**
   * Deletes the caller's attachments no Session holds yet: a chip the person removed stops
   * counting against the quota. A bound attachment is left alone.
   */
  readonly discardUnbound: (input: {
    readonly attachmentIds: readonly string[]
    readonly ownerCallerId: string
  }) => Effect.Effect<void, Error>
  readonly release: (input: {
    readonly attachmentIds: readonly string[]
    readonly sessionId: string
    readonly ownerCallerId: string
  }) => Effect.Effect<void, Error>
}

export class SessionControlAttachmentService extends Context.Service<
  SessionControlAttachmentService,
  SessionControlAttachmentServiceShape
>()('@openwaggle/SessionControlAttachmentService') {}
