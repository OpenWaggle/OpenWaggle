import { execFile } from 'node:child_process'
import { TIME_UNIT } from '@shared/constants/time'

/*
 * Stopping a Git child for its limit, a stopping Host or a cancel (ADR 0079).
 *
 * Node's own `execFile` timeout signals Git alone and destroys its output pipes, so the call
 * returns at once but a hook Git ran, and the hook's children, keep running. Here the process tree
 * below Git is read from `ps` while Git still runs, Git gets SIGTERM and then every process in the
 * tree, each before the ones it started, and the output pipes are destroyed so nothing still
 * holding them can keep the call open. The order matters: a process signalled after its child
 * can see the child die first and go on. Git writes a file unfiltered when a filter that is not
 * required dies, and a hook line `slow-check || true` passes, so a Git stopped that way finished
 * its work and exited 0 before its own signal arrived, and the stop was reported as a success.
 * A process that outlives SIGTERM gets SIGKILL 2 s later, only if `ps` still lists the same process
 * (pid and start time), and Git itself only while Node has not seen it exit, so a pid the system
 * gave to another process is never signalled. `execFile` cannot start Git in its own process
 * group (it drops `detached`), so a process a hook put in the background and left, which init
 * adopted, is not in the tree: it keeps running, and the call returns without it. Starting Git
 * with `spawn` in its own group would reach it, but would replace the output, buffer and error
 * handling of `runGit` that many tests fake through `execFile`. When `ps` cannot run, or a hook
 * starts a process after the table was read, only what the table listed is signalled, Git at
 * least; Git does not pass the signal on to its hook. On Windows, `taskkill /T /F` ends the tree
 * while Git runs, and Git is killed on its own when taskkill fails or passes its timeout.
 *
 * When Git exits, its output pipes get `GIT_OUTPUT_AFTER_EXIT_MS` to close and are then destroyed,
 * so a background process a hook left holding them cannot hold the call either. The call then
 * answers Git's own exit status: a commit Git made is reported as made.
 */

const IS_WINDOWS = process.platform === 'win32'
/** How long a stopped tree gets to end on SIGTERM before what is left of it is killed. */
const KILL_ESCALATION_MS = TIME_UNIT.TWO_SECONDS_MS
/** How long to wait for killed processes to be gone before the caller goes on anyway. */
const KILLED_EXIT_WAIT_MS = 1_000
const EXIT_POLL_MS = 50
/**
 * The longest `ps` or `taskkill` may run. Past it, or when either fails, Git alone is killed:
 * SIGTERM then SIGKILL on POSIX, `process.kill` (which always terminates) on Windows.
 */
const PROCESS_TOOL_TIMEOUT_MS = TIME_UNIT.TWO_SECONDS_MS
/** How long Git's output pipes may stay open after Git exited before they are destroyed. */
export const GIT_OUTPUT_AFTER_EXIT_MS = 1_000
const DECIMAL = 10
const PS_FIELDS = ['-A', '-o', 'pid=', '-o', 'ppid=', '-o', 'lstart=']

/** The part of a started child process the supervision needs. */
export interface SupervisedChild {
  /** Node leaves it unset on a ChildProcess that failed to start, so it is read as such. */
  readonly pid: number | undefined
  /** Calls `listener` once Node has seen the child exit; its pid may name another process then. */
  onExit(listener: () => void): void
  /** Destroys the child's stdout and stderr, so a process still holding them cannot hold the call. */
  destroyOutput(): void
}

export type GitChildStop = 'timeout' | 'abort'

/** A process as `ps` listed it: its start time tells it from a later process given the same pid. */
interface ListedProcess {
  readonly pid: number
  readonly startedAt: string
}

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

function delay(milliseconds: number) {
  return new Promise((resolve) => setTimeout(resolve, milliseconds))
}

/** Every process `ps` lists, by pid, with its parent; empty when the table cannot be read. */
function processTable() {
  return new Promise<ReadonlyMap<number, ListedProcess & { readonly parent: number }>>(
    (resolve) => {
      execFile('ps', PS_FIELDS, { timeout: PROCESS_TOOL_TIMEOUT_MS }, (error, out) => {
        const table = new Map<number, ListedProcess & { readonly parent: number }>()
        if (error) {
          resolve(table)
          return
        }
        for (const line of out.split('\n')) {
          const fields = /^\s*(?<pid>\d+)\s+(?<parent>\d+)\s+(?<startedAt>.+?)\s*$/u.exec(
            line,
          )?.groups
          if (!fields?.pid || !fields.parent || !fields.startedAt) continue
          const pid = Number.parseInt(fields.pid, DECIMAL)
          const parent = Number.parseInt(fields.parent, DECIMAL)
          table.set(pid, { pid, parent, startedAt: fields.startedAt })
        }
        resolve(table)
      })
    },
  )
}

/** The processes below `root`, parents before children; empty when `ps` failed. */
async function descendantsOf(root: number) {
  const table = await processTable()
  const children = new Map<number, ListedProcess[]>()
  for (const entry of table.values()) {
    children.set(entry.parent, [...(children.get(entry.parent) ?? []), entry])
  }
  const found: ListedProcess[] = []
  const queue = [root]
  // The iteration reaches the pids each step appends.
  for (const parent of queue) {
    for (const child of children.get(parent) ?? []) {
      found.push(child)
      queue.push(child.pid)
    }
  }
  return found
}

/** The listed processes `ps` still shows with the same start time. */
async function stillListed(processes: readonly ListedProcess[]) {
  const table = await processTable()
  return processes.filter((listed) => table.get(listed.pid)?.startedAt === listed.startedAt)
}

async function waitUntil(done: () => boolean, milliseconds: number) {
  const deadline = Date.now() + milliseconds
  while (!done() && Date.now() < deadline) await delay(EXIT_POLL_MS)
}

function endWindowsTree(pid: number) {
  return new Promise<void>((resolve) => {
    execFile(
      'taskkill',
      ['/pid', String(pid), '/T', '/F'],
      { windowsHide: true, timeout: PROCESS_TOOL_TIMEOUT_MS },
      () => resolve(),
    )
  })
}

/**
 * Stops `child` and every process it started when `timeoutMs` passes or `signal` aborts, and
 * ends the wait on output pipes a process outside that tree still holds. On POSIX, `gone` resolves
 * once a stopped tree has ended, at most a few seconds later. On Windows it resolves once the kill
 * is sent, and the caller waits for Git's exit through execFile, as runGit awaits the child's close
 * before `gone`, so a caller must not release a lock on `gone` alone. Without a child (a test
 * double), it does nothing.
 */
export function superviseGitChild(
  child: SupervisedChild | undefined,
  limits: { readonly timeoutMs: number | undefined; readonly signal: AbortSignal | undefined },
) {
  let exited = false
  let stopping = false
  let stoppedBy: GitChildStop | null = null
  let ended: Promise<void> | null = null
  let outputTimer: ReturnType<typeof setTimeout> | null = null
  let disposed = false
  child?.onExit(() => {
    exited = true
    if (!disposed) outputTimer = setTimeout(() => child.destroyOutput(), GIT_OUTPUT_AFTER_EXIT_MS)
  })

  /** Signals Git, then what `ps` listed below it; nothing once Git exited, Git's result stands. */
  const endPosixTree = async (pid: number, reason: GitChildStop) => {
    // Git may exit while the table is read: its pid, and the ones listed below it, are not ours then.
    const tree = await descendantsOf(pid).then((listed) => (exited ? null : listed))
    if (tree === null) return
    stoppedBy = reason
    // Each process before the ones it started, so none sees a child die before its own signal.
    signal(pid, 'SIGTERM')
    for (const member of tree) signal(member.pid, 'SIGTERM')
    child?.destroyOutput()
    await waitUntil(
      () => exited && tree.every((member) => !isAlive(member.pid)),
      KILL_ESCALATION_MS,
    )
    if (exited && tree.every((member) => !isAlive(member.pid))) return
    const survivors = await stillListed(tree)
    for (const member of survivors) signal(member.pid, 'SIGKILL')
    if (!exited) signal(pid, 'SIGKILL')
    await waitUntil(
      () => exited && survivors.every((member) => !isAlive(member.pid)),
      KILLED_EXIT_WAIT_MS,
    )
  }

  const endWindows = async (pid: number, reason: GitChildStop) => {
    stoppedBy = reason
    await endWindowsTree(pid)
    // taskkill may have failed or timed out; Windows terminates on any signal.
    if (!exited) signal(pid, 'SIGKILL')
    // No wait for Git's exit here: runGit already waits for it, since execFile answers only once
    // the child exited and its output closed.
    child?.destroyOutput()
  }

  const stop = (reason: GitChildStop) => {
    const pid = child?.pid
    if (stopping || exited || pid === undefined) return
    stopping = true
    ended = IS_WINDOWS ? endWindows(pid, reason) : endPosixTree(pid, reason)
  }
  const timer =
    limits.timeoutMs === undefined ? null : setTimeout(() => stop('timeout'), limits.timeoutMs)
  const onAbort = () => stop('abort')
  if (limits.signal?.aborted) onAbort()
  else limits.signal?.addEventListener('abort', onAbort, { once: true })
  return {
    /** Why this module stopped Git; null when Git exited on its own first. */
    stoppedBy: () => stoppedBy,
    /**
     * Resolves once a stopped tree has ended on POSIX, or once the kill is sent on Windows, where
     * the caller waits for Git's exit through execFile; at once when nothing was stopped.
     */
    async gone() {
      if (ended) await ended
    },
    dispose() {
      disposed = true
      if (timer) clearTimeout(timer)
      if (outputTimer) clearTimeout(outputTimer)
      limits.signal?.removeEventListener('abort', onAbort)
    },
  }
}
