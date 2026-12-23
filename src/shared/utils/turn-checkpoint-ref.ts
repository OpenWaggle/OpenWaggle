/**
 * The single owner of the Turn checkpoint ref namespace.
 *
 * Turn capture anchors every snapshot commit under this namespace so git cannot gc it, and the
 * session death path deletes the namespace so those objects do not stay reachable forever in
 * the user's repository. Two modules therefore need the same strings, and they must not derive
 * them independently: a namespace defined twice is a namespace that gets renamed in one place.
 */
const TURN_CHECKPOINT_REF_PREFIX = 'refs/openwaggle/turn-checkpoints'

/** Every checkpoint ref belonging to one session lives under this namespace. */
export function turnCheckpointSessionNamespace(sessionId: string) {
  return `${TURN_CHECKPOINT_REF_PREFIX}/${sessionId}`
}

/** The anchor ref for one captured turn. */
export function turnCheckpointRef(sessionId: string, turnId: string) {
  return `${turnCheckpointSessionNamespace(sessionId)}/${turnId}`
}

/**
 * The hidden ref that holds a Parallel Waggle member's worktree snapshot (ADR 0100): a Fusion's
 * input, and what Keep's "Also remove other worktrees" leaves behind. It lives in the member
 * Session's own checkpoint namespace on purpose, so deleting the Session deletes it with its turn
 * checkpoint refs (`deleteSessionTurnCheckpointRefs`), and no second cleanup can fall out of step.
 * The name is not a turn id: nothing reads this namespace by listing it.
 */
export const PARALLEL_WAGGLE_SNAPSHOT_REF_NAME = 'parallel-waggle-snapshot'

export function parallelWaggleSnapshotRef(sessionId: string) {
  return `${turnCheckpointSessionNamespace(sessionId)}/${PARALLEL_WAGGLE_SNAPSHOT_REF_NAME}`
}
