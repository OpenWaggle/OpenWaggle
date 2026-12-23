import { SESSION_HOST_ERROR_KINDS } from '@shared/domain/session-host-refusals'
import { Schema, SchemaCheck } from '@shared/schema'
import { SESSION_QUERY_MAX_PATH_LENGTH } from '@shared/types/session-query'
import { sessionInputIdSchema } from './session-input'

/** A worktree action names its project, or the working path that stands for it. */
export function namesItsProject(input: {
  readonly projectPath?: string
  readonly workingPath?: string
}) {
  return (
    input.projectPath !== undefined ||
    input.workingPath !== undefined ||
    'Name the project with projectPath or workingPath.'
  )
}

const worktreeCommandPathSchema = Schema.String.pipe(
  Schema.check(SchemaCheck.minLength(1)),
  Schema.check(SchemaCheck.maxLength(SESSION_QUERY_MAX_PATH_LENGTH)),
)

/**
 * Removes one worktree of a project through the Session Host's own checks: only one the
 * Settings > Worktrees inventory classifies, at the time of the call, as Safe to remove, and never
 * with force (revision 40). Without `projectPath` the project is the one `workingPath` stands for,
 * the caller's current project. The request's idempotency key is not journalled: a repeated
 * request reads the worktree again, so one already removed answers `worktree_not_found`.
 */
export const worktreeRemoveCommandSchema = Schema.Struct({
  operation: Schema.Literal('worktree-remove'),
  path: worktreeCommandPathSchema,
  projectPath: Schema.optionalKey(worktreeCommandPathSchema),
  workingPath: Schema.optionalKey(worktreeCommandPathSchema),
}).pipe(Schema.check(Schema.makeFilter(namesItsProject)))

/**
 * Makes a Session's managed worktree again at its recorded path, as the composer's Recreate
 * worktree does, when nothing is there (revision 40). Anything at the path refuses it.
 */
export const worktreeRecreateCommandSchema = Schema.Struct({
  operation: Schema.Literal('worktree-recreate'),
  sessionId: sessionInputIdSchema,
})

export const worktreeRemovedOutcomeSchema = Schema.Struct({
  operation: Schema.Literal('worktree-remove'),
  effect: Schema.Literal('worktree-removed'),
  projectPath: Schema.String,
  path: Schema.String,
  /** The branch stays: removal deletes the checkout, never the branch. */
  branch: Schema.NullOr(Schema.String),
})

/** A refused worktree removal. It names no Session, which the generic refusal requires. */
export const worktreeRemoveRejectedOutcomeSchema = Schema.Struct({
  operation: Schema.Literal('worktree-remove'),
  effect: Schema.Literal('rejected'),
  path: Schema.String,
  code: Schema.String,
  kind: Schema.Literals(SESSION_HOST_ERROR_KINDS),
  /** Why, for the agent or person who asked: the attention reasons or the Sessions using it. */
  message: Schema.String,
})

export const worktreeRecreatedOutcomeSchema = Schema.Struct({
  operation: Schema.Literal('worktree-recreate'),
  effect: Schema.Literal('worktree-recreated'),
  sessionId: Schema.String,
  path: Schema.String,
})

export const sessionWorktreeCommandSchemas = [
  worktreeRemoveCommandSchema,
  worktreeRecreateCommandSchema,
] as const

export const sessionWorktreeOutcomeSchemas = [
  worktreeRemovedOutcomeSchema,
  worktreeRemoveRejectedOutcomeSchema,
  worktreeRecreatedOutcomeSchema,
] as const
