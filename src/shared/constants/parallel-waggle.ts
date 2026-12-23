import type { SessionHostRefusalCode } from '@shared/domain/session-host-refusals'

/**
 * Parallel Waggle vocabulary and bounds (ADR 0100, docs/specs/parallel-waggle.md). A Parallel
 * Waggle sends one prompt to several models at once; each **Attempt** is a peer root Session, and
 * a **Fusion** is a Session that combines selected finished Attempts.
 */

/** Where Attempts run: each in its own managed worktree, or all in the project's folder. */
export const PARALLEL_WAGGLE_WORKSPACE_MODES = ['separate-worktrees', 'shared-folder'] as const

/**
 * Where one member works: its own managed worktree, the project's folder shared with the other
 * Attempts, or the Chat folder of a Chat. A Fusion of code always has a worktree of its own, even
 * when its Attempts shared a folder.
 */
export const PARALLEL_WAGGLE_MEMBER_WORKSPACES = [
  'worktree',
  'shared-folder',
  'chat-folder',
] as const

/**
 * What one member's Session is doing. `needs-you` is the Session waiting on the person (an
 * approval or a question). `stopped` is a Run the person interrupted.
 */
export const PARALLEL_WAGGLE_MEMBER_STATES = [
  'preparing',
  'running',
  'needs-you',
  'done',
  'failed',
  'stopped',
] as const

/**
 * The group's rolled-up status, the Host's: `needs-you` when any member waits on the person, else
 * `running` when any member is preparing or running, else `done` when at least one member
 * finished, else `failed`.
 */
export const PARALLEL_WAGGLE_GROUP_STATUSES = ['needs-you', 'running', 'done', 'failed'] as const

/** How a Fusion builds its answer: it synthesizes replies, or merges code in a fresh worktree. */
export const PARALLEL_WAGGLE_FUSION_MODES = ['answers', 'code'] as const

export const MIN_ATTEMPTS_PER_MODEL = 1
export const MAX_ATTEMPTS_PER_MODEL = 4
/** A Parallel Waggle needs at least two Attempts to compare. */
export const MIN_ATTEMPTS_PER_GROUP = 2
/** A Fusion needs at least this many finished Attempts to combine. */
export const MIN_FUSION_SOURCES = 2
/** The longest name or id `run --lineup` takes. */
export const PARALLEL_WAGGLE_LINEUP_REFERENCE_MAX_LENGTH = 256
/** Every Attempt is a Session, usually with a worktree, so the total stays bounded. */
export const MAX_ATTEMPTS_PER_GROUP = 16
/** Prompt variants (A, B, ...) share the group's Attempt cap. */
export const MAX_PROMPT_VARIANTS = MAX_ATTEMPTS_PER_GROUP
export const PARALLEL_WAGGLE_VARIANT_LABEL_MAX_LENGTH = 16
export const MAX_LINEUP_NAME_LENGTH = 80
/** A group holds its Attempts and the Fusions made from them. */
export const MAX_MEMBERS_PER_GROUP = 64
/** The Host cuts a reply to this many characters for a card; the transcript has the rest. */
export const PARALLEL_WAGGLE_REPLY_EXCERPT_MAX_LENGTH = 400
/** The group's title, cut from the prompt when the person gave none. */
export const PARALLEL_WAGGLE_PROMPT_EXCERPT_MAX_LENGTH = 400
/** Longest branch name and commit id a group summary carries. */
export const PARALLEL_WAGGLE_REF_MAX_LENGTH = 256
export const PARALLEL_WAGGLE_COMMIT_MAX_LENGTH = 64
/** Largest number of lineups one file may hold; a longer list is a corrupt or hostile file. */
export const MAX_LINEUPS_PER_FILE = 200

/**
 * Why a group command was refused. A refusal is an answer the person can act on, so it is returned
 * as an outcome with a sentence (`message`) rather than thrown; a malformed request still throws.
 * `not-implemented` stays as a wire-compatible fallback for older or stub hosts.
 */
export const PARALLEL_WAGGLE_REFUSAL_CODES = [
  'not-implemented',
  'group-not-found',
  'member-not-found',
  /** A retry of a member whose first Run did not fail before its first message. */
  'member-not-retryable',
  /** Fewer than two Attempts, or more than `MAX_ATTEMPTS_PER_GROUP`. */
  'invalid-attempt-count',
  /** A Fusion needs a selection of at least two finished members of the group. */
  'invalid-selection',
  /** A selected member is still preparing, running or waiting on the person. */
  'member-not-finished',
  /** Automatic Fusion is on, but no Fusion model is set. */
  'fusion-model-required',
  /** The model is not in the catalog, or is the virtual Auto model, which cannot be an Attempt. */
  'model-unavailable',
  /** The project's provider restrictions refuse the model's provider (ADR 0071). */
  'model-provider-restricted',
  'project-unavailable',
  /** Separate worktrees could not be created (not a Git repository, or Git refused). */
  'workspace-unavailable',
  /** The group has no active member left, or was archived. */
  'group-not-active',
  /** `run` named no models, no Lineup, and no default Lineup applies. */
  'models-required',
  /** `run` named a Lineup that is not visible in the project's scope. */
  'lineup-not-found',
  /** `run` named a Lineup by a name that more than one Lineup carries. */
  'lineup-ambiguous',
  /** `run` has no message to send: no prompt, and no Session to take one from. */
  'prompt-required',
  /** `run` names no project folder for the Attempts to work in. */
  'project-required',
  /** The Session to ask other models about is not a root Session free of any group and Run. */
  'source-not-eligible',
  /** The message to ask other models about is not a message of the person in the Session. */
  'message-not-found',
  /** The message carries attachments, which another Attempt cannot be sent again yet. */
  'message-not-resendable',
] as const satisfies readonly SessionHostRefusalCode[]

/** What a caller other than the window may do with a Parallel Waggle (decision 3, v1.1). */
export const PARALLEL_WAGGLE_OPERATIONS = [
  'run',
  'wait',
  'read',
  'fuse',
  'keep',
  'list',
  'archive',
  'rename',
  'retry',
] as const

export const PARALLEL_WAGGLE_OPERATIONS_CONTRACT_VERSION = 1 as const

/** A wait that names no timeout stops after this long; one request waits at most the Host's maximum. */
export const PARALLEL_WAGGLE_DEFAULT_WAIT_MS = 600_000
/** The longest reply `read` and `wait` give for one member, cut so a long Run cannot flood a caller. */
export const PARALLEL_WAGGLE_READ_REPLY_MAX_LENGTH = 20_000
/**
 * The most one `read` or `wait` gives for all the members of a group together, so a group of many
 * Attempts cannot flood a caller either: each reply gets an equal share, up to the per-reply limit.
 */
export const PARALLEL_WAGGLE_READ_TOTAL_MAX_LENGTH = 100_000
/** The least of its share a member's reply is cut to, however many members the group holds. */
export const PARALLEL_WAGGLE_READ_REPLY_MIN_LENGTH = 1000
/**
 * The longest `waggle_wait` the `hive` tool takes in one call, as the tool's guideline says: a
 * longer call would hold the agent's Run and its prompt cache cold. The CLI and the MCP tool wait
 * up to the Host's maximum.
 */
export const PARALLEL_WAGGLE_TOOL_MAX_WAIT_MS = 270_000
/** How often a `wait` looks at the group again. */
export const PARALLEL_WAGGLE_WAIT_POLL_MS = 2000

/**
 * What the Waggle Mode page's "Running and fusing" starts as: separate worktrees, and a Fusion
 * only when the person asks for one.
 */
export const DEFAULT_PARALLEL_WAGGLE_DEFAULTS = {
  workspace: 'separate-worktrees',
  autoFuse: false,
  fusionModel: null,
  fusionThinkingLevel: 'medium',
} as const
