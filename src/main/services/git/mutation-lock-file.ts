import { randomUUID } from 'node:crypto'
import fs from 'node:fs/promises'
import path from 'node:path'
import { isProcessThere, isSameProcessRunning, ownProcessStart } from './process-start.ts'

/*
 * The repository's mutation lock between processes. Each OpenWaggle installation and profile has
 * a Session Host of its own (ADR 0030), so two processes can change one repository at once, and
 * the lock a process keeps in memory orders only its own mutations. This one is a file in the
 * repository's common Git directory, which every checkout of the repository shares: whoever
 * creates it holds the lock, and it says which process that is.
 *
 * A process that stops while it holds the lock leaves the file. The file is then taken over,
 * once no running process has the number and the start time it names.
 */

const LOCK_FILE = 'openwaggle-mutation.lock'
const HEAD_FILE = 'HEAD'
const POLL_MS = 50
/**
 * How long the system's word on a holder's start stands while the lock file says the same. The
 * file is looked at every `POLL_MS`, and asking for the start starts `ps` where there is no
 * cheaper way: twenty a second, for as long as a commit's hooks run in the other process.
 */
const START_STANDS_MS = 1000
/** A file its creator has not written yet is empty for a moment; one that stays so is left over. */
const UNWRITTEN_GRACE_MS = 10_000
const MINUTE_MS = 60_000
const SECOND_MS = 1000

interface Holder {
  readonly pid: number
  readonly systemStart?: string
}

/**
 * The repository's lock stayed with another running process for as long as a mutation may wait,
 * or until the Session Host began to stop. The mutation did not start, so nothing was changed.
 * Its message is the sentence the person reads; a caller answers it as its ordinary refusal.
 */
export class GitMutationLockBusyError extends Error {
  override readonly name = 'GitMutationLockBusyError'
}

/** What the mutation that asks for the lock tells the wait for it. */
export interface GitMutationLockWaitSignals {
  /**
   * Whether the Session Host is draining or stopping. A wait gives up then: the Host stops only
   * once its mutations have ended, and one that waits for another process would hold it for the
   * whole of its limit.
   */
  readonly isHostStopping?: () => boolean
}

function errorCode(error: unknown) {
  return error instanceof Error && 'code' in error ? error.code : undefined
}

function parseHolder(text: string) {
  try {
    const value: unknown = JSON.parse(text)
    if (typeof value !== 'object' || value === null) return null
    const pid: unknown = Reflect.get(value, 'pid')
    const systemStart: unknown = Reflect.get(value, 'systemStart')
    if (typeof pid !== 'number') return null
    const holder: Holder = typeof systemStart === 'string' ? { pid, systemStart } : { pid }
    return holder
  } catch {
    return null
  }
}

/** The lock file of the repository whose common Git directory is `gitDir`. */
export function gitMutationLockFile(gitDir: string) {
  return path.join(gitDir, LOCK_FILE)
}

/** What one wait for the lock last learnt from the system about the process that holds it. */
interface Watch {
  /** The lock file's text whose process was found running, and when. */
  running: { readonly text: string; readonly at: number } | null
}

/**
 * Whether the process a lock file names still holds it. A lock of this process is one it left
 * behind: the caller holds this process's own lock for the repository, so nothing else here does.
 *
 * The system is asked when the holder started once per `START_STANDS_MS` and whenever the file
 * says something else. In between, a process with the holder's number is the holder: the number
 * goes to another program only after the holder has ended, and the next asking finds that out.
 */
async function isHeld(lock: string, text: string, own: Holder, watch: Watch) {
  const holder = parseHolder(text)
  if (holder === null) {
    const written = await fs.stat(lock).catch(() => null)
    return written !== null && Date.now() - written.mtimeMs < UNWRITTEN_GRACE_MS
  }
  if (holder.pid === own.pid && holder.systemStart === own.systemStart) return false
  const { running } = watch
  if (running?.text === text && Date.now() - running.at < START_STANDS_MS) {
    return isProcessThere(holder.pid)
  }
  const isRunning = await isSameProcessRunning(holder)
  watch.running = isRunning ? { text, at: Date.now() } : null
  return isRunning
}

/**
 * Takes away a lock file that was read as `judged` and found left over. The file is moved aside
 * before it is deleted, and put back when it is not that one: another process took the lock over
 * in between. Answers whether the lock can be tried for again at once.
 */
async function removeLeftOver(lock: string, judged: string) {
  const now = await fs.readFile(lock, 'utf8').catch(() => null)
  if (now !== judged) return true
  const aside = `${lock}.${randomUUID()}`
  const moved = await fs.rename(lock, aside).then(
    () => true,
    () => false,
  )
  // A file that cannot be moved stays, and is waited for like one that is held.
  if (!moved) return (await fs.readFile(lock, 'utf8').catch(() => null)) !== judged
  const taken = await fs.readFile(aside, 'utf8').catch(() => null)
  if (taken !== judged) await fs.link(aside, lock).catch(() => undefined)
  await fs.rm(aside, { force: true })
  return true
}

function duration(ms: number) {
  const [count, unit] =
    ms >= MINUTE_MS
      ? [Math.round(ms / MINUTE_MS), 'minute']
      : [Math.round(ms / SECOND_MS), 'second']
  return `${String(count)} ${unit}${count === 1 ? '' : 's'}`
}

function sleep(ms: number) {
  return new Promise<void>((resolve) => {
    setTimeout(resolve, ms)
  })
}

const notLocked = () => Promise.resolve()

/** One try at the lock: how to give it back, or what the file of the process that has it says. */
async function tryToTake(
  lock: string,
  own: Holder,
  watch: Watch,
): Promise<(() => Promise<void>) | string> {
  const content = JSON.stringify(own)
  const created = await fs.writeFile(lock, content, { flag: 'wx' }).then(
    () => 'created' as const,
    (error: unknown) =>
      errorCode(error) === 'EEXIST' ? ('held' as const) : ('unwritable' as const),
  )
  if (created === 'unwritable') return notLocked
  if (created === 'created') {
    return async () => {
      // Only this process's own: a lock that was taken over is the other process's to give back.
      const held = await fs.readFile(lock, 'utf8').catch(() => null)
      if (held === content) await fs.rm(lock, { force: true })
    }
  }
  const text = await fs.readFile(lock, 'utf8').catch(() => null)
  // Gone again between the two: its holder gave it back.
  if (text === null) return tryToTake(lock, own, watch)
  if (await isHeld(lock, text, own, watch)) return text
  return (await removeLeftOver(lock, text)) ? tryToTake(lock, own, watch) : text
}

/**
 * Takes the lock of the repository whose common Git directory is `gitDir`, and answers how to
 * give it back. A lock another running process holds is waited for, `waitLimitMs` at most; then
 * this throws a `GitMutationLockBusyError`, whose sentence names that process. It throws one at
 * once when the Session Host begins to stop while it waits. A folder that is no Git directory,
 * or one this process cannot write, has no lock to take: nothing can change that repository
 * either.
 */
export async function acquireGitMutationFileLock(
  gitDir: string,
  waitLimitMs: number,
  signals: GitMutationLockWaitSignals = {},
) {
  const isGitDirectory = await fs.access(path.join(gitDir, HEAD_FILE)).then(
    () => true,
    () => false,
  )
  if (!isGitDirectory) return notLocked
  const lock = gitMutationLockFile(gitDir)
  const systemStart = await ownProcessStart()
  const own: Holder =
    systemStart === null ? { pid: process.pid } : { pid: process.pid, systemStart }
  const deadline = Date.now() + waitLimitMs
  const watch: Watch = { running: null }
  let taken = await tryToTake(lock, own, watch)
  while (typeof taken === 'string') {
    const holder = String(parseHolder(taken)?.pid ?? 'unknown')
    if (signals.isHostStopping?.()) {
      throw new GitMutationLockBusyError(
        `The Session Host was stopping, so this did not go on waiting for another OpenWaggle process (number ${holder}) that is changing the Git repository at ${gitDir}. Nothing was changed. Try again.`,
      )
    }
    if (Date.now() >= deadline) {
      throw new GitMutationLockBusyError(
        `Another OpenWaggle process (number ${holder}) is changing the Git repository at ${gitDir} and did not finish within ${duration(waitLimitMs)}. Try again when it has finished. If no other OpenWaggle is running, delete ${lock} and try again.`,
      )
    }
    await sleep(POLL_MS)
    taken = await tryToTake(lock, own, watch)
  }
  return taken
}
