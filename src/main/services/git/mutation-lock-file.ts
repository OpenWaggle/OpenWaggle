import { randomUUID } from 'node:crypto'
import fs from 'node:fs/promises'
import path from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import * as processes from './process-start.ts'

type Holder = processes.ProcessRecord

/*
 * The repository's mutation lock between processes. Each OpenWaggle installation and profile has
 * a Session Host of its own (ADR 0030), so two processes can change one repository at once, and
 * the lock a process keeps in memory orders only its own mutations. This one is a file in the
 * repository's common Git directory, which every checkout of the repository shares: whoever
 * creates it holds the lock, and it says which process that is.
 *
 * A process that stops while it holds the lock leaves the file. The file is then taken over,
 * once no running process has the number and the start time it names.
 *
 * A child script of the tests imports this file too, so its own imports name their files.
 */

const LOCK_FILE = 'openwaggle-mutation.lock'
const HEAD_FILE = 'HEAD'
const POLL_MS = 50
/** How often a lock that was there and is gone again is tried for before the next look waits. */
const TRIES_AT_ONCE = 3
const MINUTE_MS = 60_000
const SECOND_MS = 1000
const SHOWN_TEXT_LENGTH = 200

/**
 * What stops the file from being made for a moment: too many open files, or a file the system
 * is busy with. It is tried again at every look, and the mutation is refused at its limit. The
 * second set is either a folder that cannot be written or, on Windows, the name of a file being
 * deleted, which passes: a file of another name made beside the lock tells which.
 */
const PASSING = new Set(['EMFILE', 'ENFILE', 'EBUSY', 'EAGAIN', 'EINTR'])
const MAYBE_PASSING = new Set(['EPERM', 'EACCES'])

const worked = () => true
const failed = () => false

/** A file its creator has not written yet is empty for a moment; one that stays so is left over. */
const UNWRITTEN_GRACE_MS = 10_000
/** How often, and how far apart, a lock file that cannot be removed is tried for at a release. */
const RELEASE_TRIES = 5
const RELEASE_RETRY_MS = 100

/**
 * Why a lock file is no one's any more: no process has the number it names, or that one started
 * at another time; it names this process's number, whatever start it names; or it names no
 * process, for longer than a creator takes to write it.
 */
type LeftOver = 'its-process-ended' | 'left-by-this-process' | 'never-written'

/** Whether the process a lock file names still holds it: null when it does, else why not. */
async function leftOver(lock: string, text: string, own: Holder, watch: processes.RunningWatch) {
  const answer = (why: LeftOver | null) => why
  const holder = processes.parseProcessRecord(text)
  if (holder === null) {
    const written = await fs.stat(lock).catch(() => null)
    const isFresh = written !== null && Date.now() - written.mtimeMs < UNWRITTEN_GRACE_MS
    return answer(isFresh ? null : 'never-written')
  }
  // This process holds its own lock for the repository, so the file was left behind. The start is
  // not asked: this process may have written the file before it could read its own.
  if (holder.pid === own.pid) return answer('left-by-this-process')
  return answer((await processes.isStillRunning(holder, watch)) ? null : 'its-process-ended')
}

/**
 * Takes away a lock file that was read as `judged` and found left over. The file is moved aside
 * before it is deleted, and put back when it is not that one: another process took the lock over
 * in between. Answers `removed` when this took it away, `changed` when it was another file by
 * then, and `stuck` for one that cannot be moved, which is waited for like one that is held.
 */
async function removeLeftOver(lock: string, judged: string) {
  const answer = (outcome: 'removed' | 'changed' | 'stuck') => outcome
  const now = await fs.readFile(lock, 'utf8').catch(() => null)
  if (now !== judged) return answer('changed')
  const aside = `${lock}.${randomUUID()}`
  const moved = await fs.rename(lock, aside).then(worked, failed)
  if (!moved) {
    const still = await fs.readFile(lock, 'utf8').catch(() => null)
    return answer(still === judged ? 'stuck' : 'changed')
  }
  const taken = await fs.readFile(aside, 'utf8').catch(() => null)
  if (taken !== judged) await fs.link(aside, lock).catch(() => undefined)
  await fs.rm(aside, { force: true })
  return answer(taken === judged ? 'removed' : 'changed')
}

/**
 * The repository's lock stayed with another running process for as long as a mutation may wait,
 * or until the Session Host began to stop, or the lock file could not be made in that time. The
 * mutation did not start, so nothing was changed. Its message is the sentence the person reads;
 * a caller answers it as its ordinary refusal.
 */
export class GitMutationLockBusyError extends Error {
  override readonly name = 'GitMutationLockBusyError'
}

interface Failure {
  readonly code: string
  readonly reason: string
}

/**
 * What a caller is told that the person is not, for the log: a lock file its process left behind
 * was taken away (`holder` is null for a file that named no process); the file cannot be made
 * here, so the mutation runs without it; or the mutation is done and its file could not be removed.
 */
export type GitMutationLockEvent =
  | {
      readonly kind: 'taken-over'
      readonly lock: string
      readonly why: LeftOver
      readonly holder: Holder | null
      readonly text: string
    }
  | ({ readonly kind: 'not-locked'; readonly lock: string } & Failure)
  | ({ readonly kind: 'not-released'; readonly lock: string; readonly content: string } & Failure)

/** What the mutation that asks for the lock tells the wait for it, and hears from it. */
export interface GitMutationLockWaitSignals {
  /**
   * Whether the Session Host is draining or stopping. A wait gives up then: the Host stops only
   * once its mutations have ended, and one that waits for another process would hold it for the
   * whole of its limit.
   */
  readonly isHostStopping?: () => boolean
  readonly report?: (event: GitMutationLockEvent) => void
}

/** The lock file of the repository whose common Git directory is `gitDir`. */
export function gitMutationLockFile(gitDir: string) {
  return path.join(gitDir, LOCK_FILE)
}

function duration(ms: number) {
  const inMinutes = ms >= MINUTE_MS
  const count = Math.round(ms / (inMinutes ? MINUTE_MS : SECOND_MS))
  return `${String(count)} ${inMinutes ? 'minute' : 'second'}${count === 1 ? '' : 's'}`
}

const notLocked = () => Promise.resolve()

/**
 * One try at the lock. `held`: another running process has it, and its file says `text` (nothing
 * when it cannot be read). `again`: the file was there and is gone, or was taken away, so the
 * lock can be tried for at once. `blocked`: the file cannot be made for a reason that passes.
 * `not-locked`: it cannot be made here at all.
 */
type Attempt =
  | { readonly kind: 'taken'; readonly release: () => Promise<void> }
  | { readonly kind: 'held'; readonly text: string }
  | { readonly kind: 'again' }
  | ({ readonly kind: 'blocked' | 'not-locked' } & Failure)

const attempt = (made: Attempt) => made

function failureOf(error: unknown) {
  const code = error instanceof Error && 'code' in error ? String(error.code) : 'unknown'
  const failure: Failure = { code, reason: error instanceof Error ? error.message : String(error) }
  return failure
}

/**
 * Makes the lock file with `content`, or says why not. A file that was made and could not be
 * written, on a full disk, is removed again: left empty it would be another process's to wait for.
 */
async function createLock(lock: string, content: string) {
  const handle = await fs.open(lock, 'wx').catch(failureOf)
  if ('code' in handle) return handle
  const failure = await handle.writeFile(content).then(
    () => handle.close().then(() => null, failureOf),
    async (error: unknown) => {
      await handle.close().catch(() => undefined)
      return failureOf(error)
    },
  )
  if (failure) await fs.rm(lock, { force: true }).catch(() => undefined)
  return failure
}

/** Whether a file can be made in the lock's folder at all, under a name no one else uses. */
async function canWriteBeside(lock: string) {
  const probe = `${lock}.${randomUUID()}`
  const made = await fs.writeFile(probe, '', { flag: 'wx' }).then(worked, failed)
  if (made) await fs.rm(probe, { force: true }).catch(() => undefined)
  return made
}

/** What a failure to make the lock file means for the mutation. */
async function afterFailure(lock: string, failure: Failure) {
  if (PASSING.has(failure.code)) return attempt({ kind: 'blocked', ...failure })
  if (MAYBE_PASSING.has(failure.code) && (await canWriteBeside(lock))) {
    return attempt({ kind: 'blocked', ...failure })
  }
  return attempt({ kind: 'not-locked', ...failure })
}

interface Taking {
  readonly lock: string
  readonly own: Holder
  readonly watch: processes.RunningWatch
  readonly report: (event: GitMutationLockEvent) => void
}

/** The lock file is there: whose it is, and taking it away when it is no one's. */
async function againstTheFile({ lock, own, watch, report }: Taking) {
  const text = await fs.readFile(lock, 'utf8').catch(failureOf)
  if (typeof text !== 'string') {
    // Gone again between the two: its holder gave it back. One that cannot be read is someone's.
    return attempt(text.code === 'ENOENT' ? { kind: 'again' } : { kind: 'held', text: '' })
  }
  const why = await leftOver(lock, text, own, watch)
  if (why === null) return attempt({ kind: 'held', text })
  const outcome = await removeLeftOver(lock, text)
  if (outcome === 'stuck') return attempt({ kind: 'held', text })
  if (outcome === 'removed') {
    const holder = processes.parseProcessRecord(text)
    report({ kind: 'taken-over', lock, why, holder, text: text.slice(0, SHOWN_TEXT_LENGTH) })
  }
  return attempt({ kind: 'again' })
}

/** Removes the lock file where it still says `content`, or says why it could not. */
export async function removeOwnLockFile(lock: string, content: string) {
  // Only this process's own: a lock that was taken over is the other process's to give back.
  const held = await fs.readFile(lock, 'utf8').catch(failureOf)
  // A file that is there and cannot be read may still be this process's: not removed, not done.
  if (typeof held !== 'string') return held.code === 'ENOENT' ? null : held
  return held === content ? fs.rm(lock, { force: true }).then(() => null, failureOf) : null
}

/**
 * Gives the lock back. The mutation is done by now and its outcome must not turn on this, so it
 * never throws: a file that cannot be removed (one a scanner has open on Windows) is tried for
 * a few times, then left and reported with what it says, for the caller to try for later.
 */
async function giveBack({ lock, report }: Taking, content: string) {
  let failure = await removeOwnLockFile(lock, content)
  let triesLeft = RELEASE_TRIES - 1
  while (failure !== null && triesLeft > 0) {
    triesLeft -= 1
    await sleep(RELEASE_RETRY_MS)
    failure = await removeOwnLockFile(lock, content)
  }
  if (failure !== null) report({ kind: 'not-released', lock, content, ...failure })
}

async function tryToTake(taking: Taking) {
  const content = JSON.stringify(taking.own)
  const failure = await createLock(taking.lock, content)
  if (failure === null) return attempt({ kind: 'taken', release: () => giveBack(taking, content) })
  return failure.code === 'EEXIST' ? againstTheFile(taking) : afterFailure(taking.lock, failure)
}

/** The sentence of a mutation that stops trying for the lock, after `attempt`. */
function refusal(input: {
  readonly attempt: Attempt
  readonly gitDir: string
  readonly lock: string
  readonly hostIsStopping: boolean
  readonly waitLimitMs: number
}) {
  const { attempt, gitDir, lock, hostIsStopping, waitLimitMs } = input
  if (attempt.kind === 'blocked') {
    const tried = hostIsStopping
      ? 'The Session Host was stopping, so this did not go on trying to make it.'
      : `It was tried for ${duration(waitLimitMs)}.`
    return `The lock that keeps other OpenWaggle processes out of the Git repository at ${gitDir} could not be made: ${attempt.reason}. ${tried} Nothing was changed. Try again.`
  }
  const holder = String(
    processes.parseProcessRecord(attempt.kind === 'held' ? attempt.text : '')?.pid ?? 'unknown',
  )
  if (hostIsStopping) {
    return `The Session Host was stopping, so this did not go on waiting for another OpenWaggle process (number ${holder}) that is changing the Git repository at ${gitDir}. Nothing was changed. Try again.`
  }
  return `Another OpenWaggle process (number ${holder}) is changing the Git repository at ${gitDir} and did not finish within ${duration(waitLimitMs)}. Try again when it has finished. If no other OpenWaggle is running, delete ${lock} and try again.`
}

/**
 * Takes the lock of the repository whose common Git directory is `gitDir`, and answers how to
 * give it back. A lock another running process holds is waited for, `waitLimitMs` at most; then
 * this throws a `GitMutationLockBusyError`, whose sentence names that process. It throws one at
 * once when the Session Host begins to stop while it waits.
 *
 * A lock file that cannot be made for a reason that passes (too many open files, a file being
 * deleted on Windows) is tried for in the same way, and refused at the limit. Where it cannot be
 * made at all, the mutation runs without it and the caller is told, for its log: a folder that
 * is read-only, where Git cannot change the repository either, and a full disk, where a person
 * needs Revert all and a worktree's removal to work. A folder that is no Git directory has no
 * lock to take.
 */
export async function acquireGitMutationFileLock(
  gitDir: string,
  waitLimitMs: number,
  signals: GitMutationLockWaitSignals = {},
) {
  const isGitDirectory = await fs.access(path.join(gitDir, HEAD_FILE)).then(worked, failed)
  if (!isGitDirectory) return notLocked
  const lock = gitMutationLockFile(gitDir)
  const own = await processes.ownProcessRecord()
  const deadline = Date.now() + waitLimitMs
  const report = (event: GitMutationLockEvent) => signals.report?.(event)
  const taking: Taking = { lock, own, watch: { found: null }, report }
  let last = await tryToTake(taking)
  let triedAtOnce = 0
  while (last.kind !== 'taken' && last.kind !== 'not-locked') {
    if (last.kind === 'again' && triedAtOnce < TRIES_AT_ONCE) {
      triedAtOnce += 1
    } else {
      triedAtOnce = 0
      const hostIsStopping = signals.isHostStopping?.() === true
      if (hostIsStopping || Date.now() >= deadline) {
        throw new GitMutationLockBusyError(
          refusal({ attempt: last, gitDir, lock, hostIsStopping, waitLimitMs }),
        )
      }
      await sleep(POLL_MS)
    }
    last = await tryToTake(taking)
  }
  if (last.kind === 'taken') return last.release
  taking.report({ kind: 'not-locked', lock, code: last.code, reason: last.reason })
  return notLocked
}
