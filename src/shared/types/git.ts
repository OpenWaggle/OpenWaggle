import type { SchemaType } from '@shared/schema'
import type {
  gitBranchCheckoutPayloadSchema,
  gitBranchCreatePayloadSchema,
  gitCommitPayloadSchema,
  gitWorktreeCreatePayloadSchema,
  gitWorktreeRemovePayloadSchema,
} from '@shared/schemas/git-requests'
import type { GitOutputRecordingResult } from './vcs'
import type { WorkspacePreparation } from './workspace-preparation'

export type GitFileStatus =
  | 'modified'
  | 'added'
  | 'deleted'
  | 'renamed'
  | 'copied'
  | 'untracked'
  | 'unknown'

export interface GitChangedFile {
  readonly path: string
  readonly status: GitFileStatus
  readonly staged: boolean
  readonly unstaged: boolean
  readonly additions: number
  readonly deletions: number
  /**
   * The path a rename came from, when this entry is one.
   *
   * Needed because a pathspec commit only covers the paths it is given: committing a rename with
   * just the target left the staged deletion of the source behind, so the commit contained *both*
   * files - silent content duplication - and a deletion the user never asked for stayed staged.
   */
  readonly renamedFrom?: string
}

export interface GitChangeStats {
  readonly filesChanged: number
  readonly additions: number
  readonly deletions: number
}

export interface GitStatusSummary {
  readonly branch: string
  readonly additions: number
  readonly deletions: number
  readonly filesChanged: number
  readonly changedFiles: readonly GitChangedFile[]
  /** Exact index-only totals from `git diff --cached --numstat`. */
  readonly stagedChanges?: GitChangeStats
  /** Exact working-tree-only totals from `git diff --numstat`. */
  readonly unstagedChanges?: GitChangeStats
  /** Combined branch + working-tree totals relative to the default branch merge-base. */
  readonly branchChanges?: GitChangeStats
  readonly clean: boolean
  readonly ahead: number
  readonly behind: number
  /** False when the branch tracks nothing: `ahead` and `behind` are then 0 without meaning level. */
  readonly hasUpstream?: boolean
}

export type GitCommitPayload = SchemaType<typeof gitCommitPayloadSchema>

export const GIT_COMMIT_ERROR_CODES = [
  'not-git-repo',
  'nothing-to-commit',
  'merge-in-progress',
  'empty-message',
  'case-only-rename',
  'unknown',
] as const

export type GitCommitErrorCode = (typeof GIT_COMMIT_ERROR_CODES)[number]

export interface GitCommitSuccess {
  readonly ok: true
  /** Full object id, or null when the commit succeeded but Git could not resolve HEAD afterward. */
  readonly commitHash: string | null
  readonly summary: string
  /** Session Output readiness/projection outcome. A missing hash suppresses Output creation. */
  readonly commitOutput?: GitOutputRecordingResult
}

export interface GitCommitFailure {
  readonly ok: false
  readonly code: GitCommitErrorCode
  readonly message: string
  /**
   * The commit failed after it staged paths or a hook ran, so the working tree changed anyway.
   * The Session Host sets it so the desktop app knows to tell its windows (ADR 0079).
   */
  readonly treeChanged?: true
}

export type GitCommitResult = GitCommitSuccess | GitCommitFailure

/**
 * Why a working-tree diff lists a file without its content: past the diff's size bound, a file Git
 * treats as binary, a file that could not be read (it went away, or its name is not UTF-8), or a
 * nested Git repository, which Git does not look into.
 */
export const GIT_DIFF_OMISSIONS = [
  'too-large',
  'binary',
  'unreadable',
  'nested-repository',
] as const

export type GitDiffOmission = (typeof GIT_DIFF_OMISSIONS)[number]

export interface GitFileDiff {
  readonly path: string
  readonly diff: string
  readonly additions: number
  readonly deletions: number
  /** Set when `diff` holds only the file's header, and why. */
  readonly omitted?: GitDiffOmission
}

export const GIT_WORKING_TREE_ERROR_CODES = [
  'cancelled',
  'not-git-repo',
  'no-head',
  'partial-revert',
  'unsafe-revert',
  /** The working tree changed after the person confirmed a revert; nothing was reverted. */
  'changed',
  'unknown',
] as const

export type GitWorkingTreeErrorCode = (typeof GIT_WORKING_TREE_ERROR_CODES)[number]

export interface GitWorkingTreeMutationSuccess {
  readonly ok: true
  readonly message: string
}

export interface GitWorkingTreeMutationFailure {
  readonly ok: false
  readonly code: GitWorkingTreeErrorCode
  readonly message: string
}

export type GitWorkingTreeMutationResult =
  | GitWorkingTreeMutationSuccess
  | GitWorkingTreeMutationFailure

export interface GitBranchInfo {
  readonly name: string
  /** The local branch component, with any configured remote-name prefix removed. */
  readonly localName: string
  readonly fullName: string
  readonly isCurrent: boolean
  /** True for the repository's default branch (remote HEAD target, else local main/master). */
  readonly isDefault?: boolean
  /** Absolute path of the worktree where this branch is checked out, or null/undefined. */
  readonly worktreePath?: string | null
  readonly isRemote: boolean
  readonly upstream: string | null
  readonly ahead: number
  readonly behind: number
}

export interface GitBranchListResult {
  readonly currentBranch: string | null
  readonly branches: readonly GitBranchInfo[]
}

export type GitBranchCheckoutPayload = SchemaType<typeof gitBranchCheckoutPayloadSchema>

export type GitBranchCreatePayload = SchemaType<typeof gitBranchCreatePayloadSchema>

export const GIT_DIFF_ERROR_CODES = [
  'not-git-repo',
  'bad-revision',
  /**
   * The diff was larger than the buffer allowed for it. Distinct from `unknown` because the
   * user can act on it (commit or stage in smaller pieces, exclude generated files) and because
   * nothing is actually wrong with the repository.
   */
  'diff-too-large',
  'unknown',
] as const

export type GitDiffErrorCode = (typeof GIT_DIFF_ERROR_CODES)[number]

export interface GitDiffSuccess {
  readonly ok: true
  readonly files: readonly GitFileDiff[]
  /**
   * The base ref the diff was taken against, when resolved rather than given: "Automatic" must be
   * auditable (`origin/develop` and a stale local `main` differ). Absent for the working-tree diff
   * and for an explicit ref, which the caller already knows.
   */
  readonly resolvedBaseRef?: string
  /**
   * True when "Automatic" could not resolve any default branch and fell back to the working-tree
   * diff. Without this the panel silently showed a different scope than the one it advertised.
   */
  readonly automaticFellBackToWorkingTree?: boolean
  /** The `All` diff is the working tree's, for an explicit base too; no "Automatic" claim, no notice. */
  readonly showsWorkingTree?: boolean
  /**
   * Untracked files the working-tree diff counted but did not list, past its bound on untracked
   * files. Absent when it listed them all.
   */
  readonly untrackedNotListed?: number
  /**
   * True when Git could not list the untracked files (it failed or ran out of time), so the
   * working-tree diff shows tracked changes only.
   */
  readonly untrackedUnavailable?: boolean
}

export interface GitDiffFailure {
  readonly ok: false
  readonly code: GitDiffErrorCode
  readonly message: string
}

/**
 * Loading a diff fails for ordinary, expected reasons -- a folder that is not a
 * repository, a base ref the user typed that no longer resolves. Those are results,
 * not exceptions, so callers branch on `ok` instead of wrapping every call in
 * try/catch (see ADR-less standard in .agents/standards.md).
 */
export type GitDiffResult = GitDiffSuccess | GitDiffFailure

export const GIT_BRANCH_ERROR_CODES = [
  'not-git-repo',
  'branch-not-found',
  'branch-exists',
  'dirty-worktree',
  'cleanup-failed',
  'invalid-name',
  'upstream-not-found',
  'unknown',
] as const

export type GitBranchErrorCode = (typeof GIT_BRANCH_ERROR_CODES)[number]

export interface GitBranchMutationSuccess {
  readonly ok: true
  readonly message: string
}

export interface GitBranchMutationFailure {
  readonly ok: false
  readonly code: GitBranchErrorCode
  readonly message: string
}

export type GitBranchMutationResult = GitBranchMutationSuccess | GitBranchMutationFailure

/** Read-only validation used before a branch-creating command is submitted. */
export type GitBranchValidationResult =
  | { readonly ok: true }
  | {
      readonly ok: false
      readonly code: 'required' | 'invalid-name' | 'branch-exists' | 'not-git-repo'
      readonly message: string
    }

// --- Session worktrees (ADR 0010) ---

/**
 * How a session's git work is isolated.
 * `local` edits the opened checkout; `worktree` uses a dedicated Session worktree.
 */
export type WorkspaceKind = 'local' | 'worktree'

export const WORKSPACE_KINDS = ['local', 'worktree'] as const

export interface GitWorktreeInfo {
  readonly path: string
  /** Branch checked out in the worktree, or null when detached. */
  readonly branch: string | null
  readonly head: string
  readonly isMain: boolean
  /** Git refuses normal removal while this checkout is locked. */
  readonly locked?: boolean
  /** True when Git reports this worktree's checkout folder is missing on disk. */
  readonly prunable?: boolean
  /** Managed Workspace id when recorded and ready in OpenWaggle's Host store. */
  readonly workspaceId?: string
  /** Last activity timestamp (ms) of Sessions bound to this managed worktree. */
  readonly lastUsedAt?: number
}

export interface GitWorktreeListResult {
  readonly worktrees: readonly GitWorktreeInfo[]
}

export type GitWorktreeCreatePayload = SchemaType<typeof gitWorktreeCreatePayloadSchema>

/** Whether a session's recorded worktree still exists on disk (guarding against out-of-band removal). */
export interface SessionWorktreeCheck {
  readonly exists: boolean
  readonly recorded: boolean
}

export type GitWorktreeRemovePayload = SchemaType<typeof gitWorktreeRemovePayloadSchema>

export const GIT_WORKTREE_ERROR_CODES = [
  'not-git-repo',
  'base-ref-not-found',
  'worktree-exists',
  /** A file is where a folder on the worktree's path must be, so Git cannot make the folder. */
  'worktree-path-blocked',
  'branch-exists',
  /**
   * The branch is already checked out in a different worktree. Distinct from `branch-exists`
   * because attaching would hand this session another session's commits, so the caller must
   * not retry or silently adopt it.
   */
  'branch-checked-out-elsewhere',
  'workspace-bound',
  /** A Session, Project Action, terminal, the open project, or the running app uses it. */
  'worktree-in-use',
  'dirty-worktree',
  'cleanup-failed',
  'not-found',
  'unknown',
] as const

export type GitWorktreeErrorCode = (typeof GIT_WORKTREE_ERROR_CODES)[number]

export interface GitWorktreeMutationSuccess {
  readonly ok: true
  readonly message: string
  readonly path: string
}

export interface GitWorktreeMutationFailure {
  readonly preparation?: WorkspacePreparation
  readonly ok: false
  readonly code: GitWorktreeErrorCode
  readonly message: string
}

export type GitWorktreeMutationResult = GitWorktreeMutationSuccess | GitWorktreeMutationFailure

// VCS status / source control / stacked action types live in ./vcs (kept separate for module size).
export * from './vcs'

// The Session Host's two-step confirmations (ADR 0079) live in ./git-confirmations.
export * from './git-confirmations'
