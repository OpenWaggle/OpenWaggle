import { Schema, SchemaCheck } from '@shared/schema'
import { ATTACHMENT } from '@shared/constants/resource-limits'
import { sessionDraftHandoverOverLimit } from '@shared/session-draft-handover-limits'
import { sessionIdSchema } from '@shared/types/brand'
import { sessionInputPathSchema, sessionInputTextSchema } from './session-input'
import { preparedAttachmentSchema } from './validation'
import { wagglePresetDomainSchema } from './waggle'

/**
 * The Session pop-out's IPC arguments (`docs/specs/session-pop-out.md`), the single source of the
 * types in `@shared/types/session-pop-out`.
 */

const MAX_ID_LENGTH = 4096
const MAX_HREF_LENGTH = 16_384
/** Every draft a Session can hold at once: one per branch or node, its pending and stash. */
const MAX_SESSION_DRAFTS = 256
/**
 * A draft can hold more attachments than a message sends (sending refuses past
 * `ATTACHMENT.MAX_COUNT` and says so), so the bound is only there to keep the handover finite.
 */
const MAX_DRAFT_ATTACHMENTS = 64

const popOutSessionIdSchema = sessionIdSchema.pipe(
  Schema.check(SchemaCheck.minLength(1)),
  Schema.check(SchemaCheck.maxLength(MAX_ID_LENGTH)),
)

const boundedIdSchema = Schema.String.pipe(
  Schema.check(SchemaCheck.minLength(1)),
  Schema.check(SchemaCheck.maxLength(MAX_ID_LENGTH)),
)

/** An app route the router reads, never a URL: it starts at the route root. */
const appHrefSchema = Schema.String.pipe(
  Schema.check(SchemaCheck.pattern(/^\/(?!\/)/u)),
  Schema.check(SchemaCheck.maxLength(MAX_HREF_LENGTH)),
)

/** A route's query as the router writes it: empty, or `?` and the search. */
const routeSearchSchema = Schema.String.pipe(
  Schema.check(SchemaCheck.pattern(/^(?:\?[^#]*)?$/u)),
  Schema.check(SchemaCheck.maxLength(MAX_HREF_LENGTH)),
)

/**
 * One composer draft of a Session, as a window gives it to another. Drafts cross for a Session,
 * not for a draft key: the receiving window files each under the key it builds itself, so a
 * Session moved to another project while popped out keeps its drafts.
 */
export const sessionDraftSchema = Schema.Struct({
  /**
   * Where in the Session it was written: `pending` before the Session's workspace loaded, `stash`
   * for the draft a Follow-up edit set aside, else the draft key's tail (`main`, `branch:<id>`,
   * `node:<id>`, `draft:<id>`).
   */
  position: boundedIdSchema,
  /** The project the giving window filed it under; `null` for none. */
  projectPath: Schema.NullOr(sessionInputPathSchema),
  input: sessionInputTextSchema,
  attachments: Schema.Array(preparedAttachmentSchema).pipe(
    Schema.check(SchemaCheck.maxItems(MAX_DRAFT_ATTACHMENTS)),
  ),
  wagglePreset: Schema.NullOr(wagglePresetDomainSchema),
})

/**
 * A Follow-up edit open in the drafts (ADR 0044): the queued message the draft at `position`
 * edits, and the hold the receiving window adopts. The attachments it names already exist on the
 * Host, so the receiving window must never discard them.
 */
export const sessionDraftFollowUpEditSchema = Schema.Struct({
  followUpId: boundedIdSchema,
  holdId: boundedIdSchema,
  position: boundedIdSchema,
  hostReferencedAttachmentIds: Schema.Array(boundedIdSchema).pipe(
    Schema.check(SchemaCheck.maxItems(MAX_DRAFT_ATTACHMENTS)),
  ),
})

/**
 * The bytes behind an image attachment's preview, so the receiving window can show the image of a
 * message it sends. Sent once per attachment: a later sync of the same draft carries text only.
 */
export const sessionDraftPreviewSchema = Schema.Struct({
  attachmentId: boundedIdSchema,
  mimeType: boundedIdSchema,
  bytes: Schema.Uint8Array.pipe(
    Schema.check(
      Schema.makeFilter(
        (value) =>
          value.byteLength <= ATTACHMENT.MAX_IMAGE_SIZE_BYTES ||
          `A preview must not exceed ${String(ATTACHMENT.MAX_IMAGE_SIZE_BYTES)} bytes.`,
      ),
    ),
  ),
})

/**
 * Everything a window holds unsent for one Session, handed to another window, within its limits
 * together (`SESSION_DRAFT_HANDOVER_LIMITS`).
 */
export const sessionDraftHandoverSchema = Schema.Struct({
  drafts: Schema.Array(sessionDraftSchema).pipe(
    Schema.check(SchemaCheck.maxItems(MAX_SESSION_DRAFTS)),
  ),
  /** The pending draft was edited, even to empty: hydration keeps it over the branch's. */
  editedPending: Schema.Boolean,
  followUpEdit: Schema.optionalKey(sessionDraftFollowUpEditSchema),
  previews: Schema.Array(sessionDraftPreviewSchema).pipe(
    Schema.check(SchemaCheck.maxItems(MAX_SESSION_DRAFTS)),
  ),
  /**
   * The message a draft branch starts from, while the giving window was on one ("Branch from
   * message"): a composer builds the `draft:<id>` key only while its window has that draft branch.
   */
  draftBranchSourceNodeId: Schema.optionalKey(boundedIdSchema),
}).pipe(
  Schema.check(Schema.makeFilter((handover) => sessionDraftHandoverOverLimit(handover) ?? true)),
)

/** Names one return of a Session's drafts from a closed pop-out. */
const returnIdSchema = Schema.Int.pipe(Schema.check(SchemaCheck.positive()))

/** The main window pops a Session out, at the branch and node it showed, with its drafts. */
export const sessionPopOutOpenRequestSchema = Schema.Struct({
  sessionId: popOutSessionIdSchema,
  branchId: Schema.optionalKey(boundedIdSchema),
  nodeId: Schema.optionalKey(boundedIdSchema),
  drafts: Schema.optionalKey(sessionDraftHandoverSchema),
  /**
   * The Session's return this window filed and has not been able to name filed yet: the main
   * process drops those drafts rather than give them to the pop-out again, since this window has
   * them, or sent them.
   */
  filedReturnId: Schema.optionalKey(returnIdSchema),
})

/**
 * What the main window shows once it has opened a Session the pop-out gave back, for a control the
 * pop-out cannot show: a Right panel surface by its id, the Right panel on its remembered surface,
 * the Terminal, or one turn's diff and file (`useTurnReveal`). The main window ignores a surface it
 * does not know.
 */
export const sessionOpenRevealSchema = Schema.Union([
  Schema.Struct({ kind: Schema.Literal('surface'), surface: boundedIdSchema }),
  Schema.Struct({ kind: Schema.Literal('panel') }),
  Schema.Struct({ kind: Schema.Literal('terminal') }),
  /** The Hive panel with only the Session's Running Workers: its header's link (#639). */
  Schema.Struct({ kind: Schema.Literal('running-workers') }),
  Schema.Struct({
    kind: Schema.Literal('turn-diff'),
    turnId: boundedIdSchema,
    filePath: Schema.NullOr(boundedIdSchema),
  }),
])

/**
 * The pop-out gives its Session back to the main window and closes (Return to app, or a click it
 * cannot show). `search` is the Session route's query the main window opens it with: the branch,
 * the node and any panel; `reveal` is what it shows once it has.
 */
export const sessionPopOutReturnRequestSchema = Schema.Struct({
  sessionId: popOutSessionIdSchema,
  search: routeSearchSchema,
  reveal: Schema.optionalKey(sessionOpenRevealSchema),
  /** The pop-out was on a draft branch (`sessionDraftHandoverSchema`), which the main window opens. */
  draftBranchSourceNodeId: Schema.optionalKey(boundedIdSchema),
})

/**
 * A request about the popped-out Session alone: the main window takes it back as it opens it, its
 * pop-out closes because the Session is gone, or the pop-out reads its drafts as it starts.
 */
export const sessionPopOutSessionRequestSchema = Schema.Struct({
  sessionId: popOutSessionIdSchema,
})

/** At most this many returned drafts are acknowledged in one take; a take names few. */
const MAX_ACKNOWLEDGED_RETURNS = 256

/**
 * The main window takes returned drafts in two steps: it reads what waits, files it, then takes
 * again naming what it filed, which the main process then lets go. Drafts it read and did not file,
 * as when the page reloads in between, wait for the next take.
 */
export const sessionPopOutTakeReturnedDraftsSchema = Schema.Struct({
  filed: Schema.Array(
    Schema.Struct({
      sessionId: popOutSessionIdSchema,
      returnId: returnIdSchema,
    }),
  ).pipe(Schema.check(SchemaCheck.maxItems(MAX_ACKNOWLEDGED_RETURNS))),
})

/**
 * The pop-out closes, as its close button closes it. A pop-out whose Session is gone says so with
 * `reason`: its drafts go to the main window's New session, or with the Session when the user
 * deleted it.
 */
export const sessionPopOutCloseRequestSchema = Schema.Struct({
  sessionId: popOutSessionIdSchema,
  reason: Schema.optionalKey(Schema.Literal('session-gone')),
})

/**
 * The pop-out's drafts, sent as they change and once more, `final`, when the controller asks for
 * them as the pop-out closes.
 */
export const sessionPopOutDraftSyncSchema = Schema.Struct({
  sessionId: popOutSessionIdSchema,
  handover: sessionDraftHandoverSchema,
  final: Schema.Boolean,
})

/**
 * What the main window is asked to do (`docs/specs/session-pop-out.md`): open a Session, with the
 * route query to open it at and, for a fork or a clone, the text its composer starts with; start
 * a new session in a project (`null` for a new Chat); or open any other app location, such as
 * Settings. A Session the pop-out gave back can name what to show once it is open (`reveal`). The pop-out names the intent, and the main window acts on it.
 */
export const mainWindowNavigationRequestSchema = Schema.Union([
  Schema.Struct({
    kind: Schema.Literal('open-session'),
    sessionId: popOutSessionIdSchema,
    search: routeSearchSchema,
    draftText: Schema.optionalKey(sessionInputTextSchema),
    reveal: Schema.optionalKey(sessionOpenRevealSchema),
    draftBranchSourceNodeId: Schema.optionalKey(boundedIdSchema),
  }),
  Schema.Struct({
    kind: Schema.Literal('new-session'),
    projectPath: Schema.NullOr(sessionInputPathSchema),
  }),
  Schema.Struct({
    kind: Schema.Literal('location'),
    href: appHrefSchema,
  }),
])
