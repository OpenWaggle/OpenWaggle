/**
 * The worktree space worker's contract (worktree-space-worker-entry.ts): measure requests posted
 * from the Host, replies posted back, and the close message. Uses plain type guards rather than
 * Effect Schema so the worker entry bundles no schema library and starts fast (#537).
 */

/** The file the main build emits the worktree space worker entry to, beside the main bundle. */
export const WORKTREE_SPACE_WORKER_FILE_NAME = 'worktree-space-worker-entry.js'

/** Message that tells the worker thread to close its port and exit cleanly. */
export const WORKTREE_SPACE_CLOSE_MESSAGE = 'close'

/** Byte length of the SharedArrayBuffer carrying one Int32 cancellation flag. */
export const WORKTREE_SPACE_CANCEL_FLAG_BYTES = 4

export interface WorktreeSpaceMeasureRequest {
  readonly id: number
  readonly root: string
  /** Int32 flag: non-zero asks the worker to abort the current walk promptly. */
  readonly cancelFlag: SharedArrayBuffer
}

export type WorktreeSpaceWorkerReply =
  | { readonly id: number; readonly ok: true; readonly bytes: number }
  | { readonly id: number; readonly ok: false; readonly cancelled: true }
  | { readonly id: number; readonly ok: false; readonly cancelled: false; readonly error: string }

function isRecord(value: unknown): value is object {
  return typeof value === 'object' && value !== null
}

function isSafeId(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value)
}

export function isWorktreeSpaceMeasureRequest(
  value: unknown,
): value is WorktreeSpaceMeasureRequest {
  if (!isRecord(value)) return false
  return (
    'id' in value &&
    isSafeId(value.id) &&
    'root' in value &&
    typeof value.root === 'string' &&
    value.root.length > 0 &&
    'cancelFlag' in value &&
    value.cancelFlag instanceof SharedArrayBuffer &&
    value.cancelFlag.byteLength >= WORKTREE_SPACE_CANCEL_FLAG_BYTES
  )
}

function parseFailedReply(id: number, value: object) {
  if (!('cancelled' in value) || typeof value.cancelled !== 'boolean') return undefined
  if (value.cancelled) {
    return { id, ok: false, cancelled: true } satisfies WorktreeSpaceWorkerReply
  }
  if (!('error' in value) || typeof value.error !== 'string') return undefined
  return { id, ok: false, cancelled: false, error: value.error } satisfies WorktreeSpaceWorkerReply
}

export function worktreeSpaceWorkerReply(value: unknown) {
  if (!isRecord(value) || !('id' in value) || !isSafeId(value.id)) return undefined
  if (!('ok' in value) || typeof value.ok !== 'boolean') return undefined
  if (!value.ok) return parseFailedReply(value.id, value)
  if (!('bytes' in value) || typeof value.bytes !== 'number' || !Number.isFinite(value.bytes)) {
    return undefined
  }
  return { id: value.id, ok: true, bytes: value.bytes } satisfies WorktreeSpaceWorkerReply
}
