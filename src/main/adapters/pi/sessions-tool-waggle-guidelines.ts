import { PARALLEL_WAGGLE_TOOL_MAX_WAIT_MS } from '@shared/constants/parallel-waggle'

/**
 * The Parallel Waggle rules of the full Hive rules (`help`), for a grant that can start a group
 * (v1.1, ADR 0105). The system prompt does not carry them: only the action names do.
 */
export const PARALLEL_WAGGLE_GUIDELINES = [
  'waggle_run sends one message to several models at once, each in a Session of its own: name models ([{ model: "provider/model", attempts? }]) or a lineup, else the default lineup is used, and it fails when there is none. Use it only when the user asks to compare models; 2 to 16 Attempts in all.',
  'waggle_run with fromSession asks other models about a message of that Session (the latest of the user, or messageNodeId): the Session joins as an Attempt and every model you name forks just before the message and gets it again, each in its own worktree.',
  `waggle_run returns at once with the group id, and nothing wakes you when the Attempts settle. Poll waggle_read (settled says whether any Attempt still runs), or waggle_wait with timeoutMs ≤ ${String(PARALLEL_WAGGLE_TOOL_MAX_WAIT_MS)}, then compare the Attempts, and waggle_fuse them or waggle_keep one (it archives the others). Attempts are ordinary root Sessions, not your Workers.`,
]
