import { WorkingPath } from '../types/brand'
import type { SessionSummary } from '../types/session'

/**
 * Pure display helper for Session worktree paths, shared between the main
 * process worktree service and the renderer worktree surface (ADR 0010).
 */
export function formatWorktreePathForDisplay(worktreePath: string) {
  const trimmed = worktreePath.trim()
  if (!trimmed) return worktreePath
  const normalized = trimmed.replace(/\\/g, '/').replace(/\/+$/, '')
  const parts = normalized.split('/')
  const lastPart = parts[parts.length - 1]?.trim() ?? ''
  return lastPart.length > 0 ? lastPart : trimmed
}

/**
 * The effective working directory for a session's git operations (ADR 0010):
 * the Session worktree in worktree mode, otherwise the opened checkout. Used so
 * diff/status/revert/stage/stacked actions never target the wrong tree.
 *
 * The sole producer of a {@link WorkingPath}: branding the result here means a
 * working-tree read or mutation can only be fed from this rule, never from a raw
 * repository path. In local mode the working tree is the checkout itself, so the
 * repository path is rebranded as the working path — same string, correct role.
 */
export function resolveSessionWorkingDir(
  session: Pick<SessionSummary, 'workspaceKind' | 'worktreePath'> | null,
  openedProjectPath: string | null,
) {
  if (session?.workspaceKind === 'worktree' && session.worktreePath) {
    return WorkingPath(session.worktreePath)
  }
  return openedProjectPath === null ? null : WorkingPath(openedProjectPath)
}

/**
 * Length of the session-id prefix used by the *legacy* Session worktree branch convention.
 *
 * Kept only to find branches minted before the convention changed - see
 * {@link legacySessionWorktreeBranch}. Do not use it for new branches.
 */
const LEGACY_SESSION_WORKTREE_SHORT_ID_LENGTH = 8

/**
 * The single owner of the Session worktree branch namespace.
 *
 * Two independent features mint branches here: ADR 0010/0018 Session worktrees (keyed by the
 * session id) and MCP session-control worktrees (keyed by a content hash that also names
 * their directory). Their ids differ on purpose, but the namespace must be defined once so
 * renaming it cannot leave one feature behind.
 */
export const SESSION_WORKTREE_BRANCH_PREFIX = 'ow/session-'
export const DEFAULT_WORKTREE_BRANCH_PREFIX = 'ow'

const INVALID_BRANCH_CHAR_RE = /[ ~^:?*[\\]/u
const FIRST_PRINTABLE_ASCII = 0x20
const ASCII_DEL = 0x7f

function hasControlCharacter(value: string) {
  for (let index = 0; index < value.length; index += 1) {
    const code = value.charCodeAt(index)
    if (code < FIRST_PRINTABLE_ASCII || code === ASCII_DEL) return true
  }
  return false
}

/** Validates a Git branch ref name (equivalent to `git check-ref-format --branch`). */
export function isValidGitBranchName(raw: string) {
  const name = raw.trim()
  if (!name || name === '@' || name.toUpperCase() === 'HEAD') return false
  if (hasControlCharacter(name) || INVALID_BRANCH_CHAR_RE.test(name)) return false
  if (name.startsWith('-') || name.startsWith('/') || name.endsWith('/') || name.endsWith('.')) {
    return false
  }
  if (name.includes('..') || name.includes('//') || name.includes('@{')) return false
  const segments = name.split('/')
  return segments.every(
    (segment) =>
      segment.length > 0 &&
      !segment.startsWith('.') &&
      !segment.endsWith('.') &&
      !segment.endsWith('.lock'),
  )
}

/** Branch for an already-derived worktree id, whatever scheme produced it. */
export function sessionWorktreeBranchForId(worktreeId: string) {
  return `${SESSION_WORKTREE_BRANCH_PREFIX}${worktreeId}`
}

/**
 * The branch a Session worktree lives on.
 *
 * Single source of truth for this convention: worktree birth and worktree recreation must
 * agree exactly, because recreation reattaches the surviving branch to preserve commits made
 * in the old tree. When the two derived the name differently, recreation silently created a
 * divergent branch and stranded the session's commits on the old one.
 *
 * Uses the **full** session id, matching the worktree directory. It previously used the first
 * 8 characters, which collide: the session id is a UUIDv7 whose leading 32 bits are the top
 * bits of a millisecond timestamp, so the first 8 hex characters only change once every
 * ~65 seconds (measured: ids 10s apart share `01a014fc`). Two worktree-mode sessions created
 * in the same bucket therefore derived the *same* branch, which either made the second
 * session unable to run or - if the first session's worktree had been removed while its
 * branch survived - silently attached the second session to the first session's commits.
 */
export function sessionWorktreeBranch(sessionId: string) {
  return sessionWorktreeBranchForId(sessionId)
}

/**
 * The branch a Session worktree was given before the collision fix.
 *
 * Sessions born under the old convention still own a branch named from the first 8 characters
 * of their id, and that branch may carry commits. Recreation checks for it so those commits
 * are reattached instead of stranded; nothing should ever *create* this name.
 */
export function legacySessionWorktreeBranch(sessionId: string) {
  return sessionWorktreeBranchForId(sessionId.slice(0, LEGACY_SESSION_WORKTREE_SHORT_ID_LENGTH))
}

/**
 * Whether two paths name the same working tree: equal once separators and trailing slashes are
 * normalised, or one nested inside the other (a project opened at a subfolder of its checkout).
 * Main's Git status cache and the renderer's diff memory match a `git:working-tree-changed`
 * broadcast with it.
 *
 * Purely textual: it resolves no symlinks and folds no case, so `/tmp` and `/private/tmp`, or
 * `/Repo` and `/repo`, are different trees. That holds because main broadcasts the same path
 * string the renderer passed to the Git call that changed the tree.
 */
export function isSameWorkingTree(a: string, b: string) {
  const left = normalizeTreePath(a)
  const right = normalizeTreePath(b)
  if (left === right) return true
  return left.startsWith(`${right}/`) || right.startsWith(`${left}/`)
}

function normalizeTreePath(value: string) {
  return value.replace(/\\/g, '/').replace(/\/+$/, '')
}
