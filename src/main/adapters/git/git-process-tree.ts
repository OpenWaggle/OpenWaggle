import { execFile } from 'node:child_process'
import { TIME_UNIT } from '@shared/constants/time'

/*
 * A Git child stopped for its limit or a stopping Host (ADR 0079) must end with everything it
 * started: a hook runs as Git's child and may start children of its own, such as a linter or a
 * prompt. Signalling Git alone left the hook and its children running, holding the output pipe
 * open, so the stop waited for them anyway. `execFile` cannot start a child in its own process
 * group (it drops `detached`), so the tree is found from the process table, before Git exits and
 * its children are handed to init, and every process in it is signalled. On Windows,
 * `taskkill /T /F` ends the tree.
 */

const IS_WINDOWS = process.platform === 'win32'
/** How long a stopped tree gets to end on SIGTERM before it is killed. */
const KILL_ESCALATION_MS = TIME_UNIT.TWO_SECONDS_MS
/** How long to wait for a stopped tree to be gone before the caller goes on anyway. */
const TREE_EXIT_WAIT_MS = TIME_UNIT.FIVE_SECONDS_MS
const TREE_EXIT_POLL_MS = 50
const PS_TIMEOUT_MS = TIME_UNIT.FIVE_SECONDS_MS
const DECIMAL = 10

/** The part of a started child process the supervision needs. */
export interface SupervisedChild {
  /** Node leaves it unset on a ChildProcess that failed to start, so it is read as such. */
  readonly pid: number | undefined
  kill(signal?: NodeJS.Signals): boolean
}

export type GitChildStop = 'timeout' | 'abort'

function isAlive(pid: number) {
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}

function signal(pid: number, name: NodeJS.Signals) {
  try {
    process.kill(pid, name)
  } catch {
    // Already gone.
  }
}

/** `root` and every process below it, from `ps`; just `root` when the table cannot be read. */
function processTree(root: number) {
  return new Promise<readonly number[]>((resolve) => {
    execFile(
      'ps',
      ['-A', '-o', 'pid=', '-o', 'ppid='],
      { timeout: PS_TIMEOUT_MS },
      (error, out) => {
        if (error) {
          resolve([root])
          return
        }
        const children = new Map<number, number[]>()
        for (const line of out.split('\n')) {
          const [pid, parent] = line
            .trim()
            .split(/\s+/u)
            .map((value) => Number.parseInt(value, DECIMAL))
          if (
            pid === undefined ||
            parent === undefined ||
            Number.isNaN(pid) ||
            Number.isNaN(parent)
          ) {
            continue
          }
          children.set(parent, [...(children.get(parent) ?? []), pid])
        }
        const tree = [root]
        // The iteration reaches the children each step appends.
        for (const member of tree) tree.push(...(children.get(member) ?? []))
        resolve(tree)
      },
    )
  })
}

function endWindowsTree(pid: number) {
  return new Promise<void>((resolve) => {
    execFile('taskkill', ['/pid', String(pid), '/T', '/F'], { windowsHide: true }, () => resolve())
  })
}

async function allGone(pids: readonly number[]) {
  const deadline = Date.now() + TREE_EXIT_WAIT_MS
  while (pids.some(isAlive) && Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, TREE_EXIT_POLL_MS))
  }
}

/** Signals the tree below `pid` with SIGTERM, then SIGKILL; resolves once it is gone. */
async function endPosixTree(pid: number) {
  const tree = await processTree(pid)
  // Deepest first, so a parent does not restart a child it sees exit.
  for (const member of [...tree].reverse()) signal(member, 'SIGTERM')
  const escalation = setTimeout(() => {
    for (const member of tree) if (isAlive(member)) signal(member, 'SIGKILL')
  }, KILL_ESCALATION_MS)
  await allGone(tree)
  for (const member of tree) if (isAlive(member)) signal(member, 'SIGKILL')
  clearTimeout(escalation)
  await allGone(tree)
}

/**
 * Stops `child` and every process it started when `timeoutMs` passes or `signal` aborts. `gone`
 * resolves once a stopped tree has ended, so a caller holding a lock releases it after the
 * processes are really gone. Without a child (a test double), it does nothing.
 */
export function superviseGitChild(
  child: SupervisedChild | undefined,
  limits: { readonly timeoutMs: number | undefined; readonly signal: AbortSignal | undefined },
) {
  let stoppedBy: GitChildStop | null = null
  let ended: Promise<void> | null = null
  const stop = (reason: GitChildStop) => {
    const pid = child?.pid
    if (stoppedBy !== null || pid === undefined) return
    stoppedBy = reason
    ended = IS_WINDOWS ? endWindowsTree(pid) : endPosixTree(pid)
  }
  const timer =
    limits.timeoutMs === undefined ? null : setTimeout(() => stop('timeout'), limits.timeoutMs)
  const onAbort = () => stop('abort')
  if (limits.signal?.aborted) onAbort()
  else limits.signal?.addEventListener('abort', onAbort, { once: true })
  return {
    stoppedBy: () => stoppedBy,
    /** Resolves once a stopped child and its tree are gone; at once when nothing was stopped. */
    async gone() {
      if (ended) await ended
    },
    dispose() {
      if (timer) clearTimeout(timer)
      limits.signal?.removeEventListener('abort', onAbort)
    },
  }
}
