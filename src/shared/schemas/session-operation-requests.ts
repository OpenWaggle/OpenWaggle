/**
 * The request objects and ids the desktop window passes to the `sessions:*` IPC channels.
 *
 * Each schema is the one source of its payload: `@shared/types/session` exports the types
 * inferred from them, and the Host's Session operations decode the channel arguments with them.
 * The messages name the id or field that is refused, as the hand-written validators did.
 */
import { Schema, SchemaCheck } from '@shared/schema'
import { isSessionInputTextWithinLimit, SESSION_INPUT_LIMITS } from '@shared/session-input-limits'
import { SessionBranchId, SessionId, SessionNodeId } from '@shared/types/brand'
import { WORKSPACE_KINDS } from '@shared/types/git'
import { isValidGitBranchName } from '@shared/utils/worktree'
import * as Struct from 'effect/Struct'

/** A non-blank id within the Session input limit, refused with `label` in the message. */
function sessionOperationIdSchema(label: string) {
  const blank = `${label} must be a non-empty string.`
  return Schema.String.annotate({ message: blank }).pipe(
    Schema.check(Schema.makeFilter((value) => value.trim().length > 0 || blank)),
    Schema.check(
      Schema.makeFilter(
        (value) =>
          value.length <= SESSION_INPUT_LIMITS.idLength || `${label} exceeds the input limit.`,
      ),
    ),
  )
}

export const sessionOperationSessionIdSchema = sessionOperationIdSchema('Session ID').pipe(
  Schema.fromBrand('SessionId', SessionId),
)
export const sessionOperationNodeIdSchema = sessionOperationIdSchema('Session node ID').pipe(
  Schema.fromBrand('SessionNodeId', SessionNodeId),
)
export const sessionOperationBranchIdSchema = sessionOperationIdSchema('Session branch ID').pipe(
  Schema.fromBrand('SessionBranchId', SessionBranchId),
)

/**
 * A request to reposition one pin, expressed by the neighbours it should land between.
 *
 * Neighbours are session ids rather than sort keys so callers work from what they
 * rendered and never handle keys. `null` on either side means that end of the list.
 */
export const pinnedSessionMoveSchema = Schema.Struct({
  sessionId: sessionOperationSessionIdSchema,
  afterSessionId: Schema.NullOr(sessionOperationSessionIdSchema),
  beforeSessionId: Schema.NullOr(sessionOperationSessionIdSchema),
}).annotate({ message: 'Pinned Session move must be an object.' })

export const sessionWorkspaceSelectionSchema = Schema.Struct({
  branchId: Schema.optionalKey(Schema.NullOr(sessionOperationBranchIdSchema)),
  nodeId: Schema.optionalKey(Schema.NullOr(sessionOperationNodeIdSchema)),
}).annotate({ message: 'Session workspace selection must be an object.' })

const treeUiStatePatchFieldsSchema = Schema.Struct({
  expandedNodeIds: Schema.optionalKey(
    Schema.Array(sessionOperationNodeIdSchema).pipe(
      Schema.check(
        SchemaCheck.maxItems(SESSION_INPUT_LIMITS.expandedTreeNodeItems, {
          message: 'Expanded session node IDs exceed the input limit.',
        }),
      ),
    ),
  ),
  branchesSidebarCollapsed: Schema.optionalKey(
    Schema.Boolean.annotate({ message: 'Branches sidebar collapsed must be a boolean.' }),
  ),
  /** Durable read receipt for terminal Run state. */
  lastVisitedAt: Schema.optionalKey(
    Schema.Number.pipe(
      Schema.check(SchemaCheck.int()),
      Schema.check(SchemaCheck.nonNegative()),
    ).annotate({
      message: 'Session last-visited timestamp must be a non-negative integer.',
    }),
  ),
}).annotate({ message: 'Session tree UI state patch must be an object.' })

/** A change to a Session tree's UI state; it changes at least one field. */
export const sessionTreeUiStatePatchSchema = treeUiStatePatchFieldsSchema.pipe(
  Schema.check(
    Schema.makeFilter(
      (patch) =>
        patch.expandedNodeIds !== undefined ||
        patch.branchesSidebarCollapsed !== undefined ||
        patch.lastVisitedAt !== undefined ||
        'Session tree UI state patch must include at least one field.',
    ),
  ),
)

const navigationInstructionsMessage = 'Session navigation custom instructions must be non-empty.'

export const sessionNavigateTreeOptionsSchema = Schema.Struct({
  summarize: Schema.optionalKey(
    Schema.Boolean.annotate({
      message: 'Session navigation summarize must be a boolean.',
    }),
  ),
  customInstructions: Schema.optionalKey(
    Schema.String.annotate({ message: navigationInstructionsMessage }).pipe(
      Schema.check(
        Schema.makeFilter(
          (value) =>
            (value.trim().length > 0 && isSessionInputTextWithinLimit(value)) ||
            navigationInstructionsMessage,
        ),
      ),
    ),
  ),
}).annotate({ message: 'Session navigation options must be an object.' })

/** Per-session worktree birth plan persisted by the composer strip (WS1b). */
export const sessionWorktreePlanSchema = Schema.Struct({
  workspaceKind: Schema.Literals(WORKSPACE_KINDS).annotate({
    message: 'Workspace kind must be local or worktree.',
  }),
  baseRef: Schema.NullOr(
    Schema.String.annotate({
      message: 'Session Worktree base ref must be a string or null.',
    }),
  ),
  startFromOrigin: Schema.Boolean.annotate({
    message: 'Session Worktree origin selection must be a boolean.',
  }),
  customBranch: Schema.optionalKey(
    Schema.NullOr(
      Schema.String.annotate({
        message: 'Session Worktree custom branch must be a string or null.',
      }).pipe(
        Schema.check(
          Schema.makeFilter(
            (value) =>
              value.trim().length === 0 ||
              isValidGitBranchName(value) ||
              'Session Worktree custom branch must be a valid Git branch name.',
          ),
        ),
      ),
    ),
  ),
  existingWorkspaceId: Schema.optionalKey(
    Schema.NullOr(
      Schema.String.annotate({
        message: 'Session existing workspace ID must be a string or null.',
      }),
    ),
  ),
  folderHint: Schema.optionalKey(
    Schema.NullOr(
      Schema.String.annotate({
        message: 'Session worktree folder hint must be a string or null.',
      }),
    ),
  ),
  carryUncommittedChanges: Schema.optionalKey(
    Schema.Boolean.annotate({
      message: 'Session worktree carry uncommitted changes must be a boolean.',
    }),
  ),
}).annotate({ message: 'Session worktree plan must be an object.' })

/** How the desktop user deletes a Session. */
export const sessionDeleteOptionsSchema = Schema.Struct({
  /** As part of removing its project: a discovered Pi file stays listable (ADR 0051). */
  removingProject: Schema.optionalKey(
    Schema.Boolean.annotate({
      message: 'Session delete option removingProject must be a boolean.',
    }),
  ),
  /** Only while still archived (the Archived items page); see `SESSION_NOT_ARCHIVED_MESSAGE`. */
  requireArchived: Schema.optionalKey(Schema.Boolean),
}).annotate({ message: 'Session delete options are invalid.' })

/** Deleting the notes the deleted Sessions saved too, when the person ticked it (#622). */
const deleteSavedNotesField = Schema.optionalKey(
  Schema.Boolean.annotate({
    message: 'Session delete option deleteSavedNotes must be a boolean.',
  }),
)

/**
 * The delete options the window may send on `sessions:delete`. `requireArchived` is the Host's
 * own guard for Archived items deletion, so the window cannot ask for it.
 */
export const sessionDeleteRequestOptionsSchema = Schema.Struct({
  ...sessionDeleteOptionsSchema.mapFields(Struct.pick(['removingProject'])).fields,
  deleteSavedNotes: deleteSavedNotesField,
}).annotate({ message: 'Session delete options are invalid.' })

/** The options the window may send on `sessions:delete-archived-sessions`. */
export const archivedSessionsDeleteRequestOptionsSchema = Schema.Struct({
  deleteSavedNotes: deleteSavedNotesField,
}).annotate({ message: 'Archived sessions delete options are invalid.' })
