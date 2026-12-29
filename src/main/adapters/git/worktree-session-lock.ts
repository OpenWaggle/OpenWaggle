import { createLogger } from '../../logger'
import { withFileSystem } from '../../platform/platform-file-errors'
import { platformPath } from '../../platform/platform-services'
import { pathExists, pathNotFound, realPathOf } from './platform-files'
import { runGit } from './run-git'
import { isSameFolder } from './worktree-failures'

/*
 * OpenWaggle locks every worktree it makes for a Session with `git worktree lock`, so a plain
 * `git worktree remove` or `prune` (an agent freeing disk space, a script, a person in a
 * terminal) refuses it and prints the reason below. Only OpenWaggle's own removal path takes the
 * lock off, after its checks that no Session still uses the worktree. A lock with any other reason
 * is a person's, and keeps its meaning everywhere: Settings shows it and asks before ignoring it.
 *
 * `git worktree add` writes its own `locked` file ("initializing") while it checks files out, so
 * a lock is OpenWaggle's only when its reason starts with this prefix.
 */
const SESSION_LOCK_PREFIX = 'OpenWaggle:'
const INITIALIZING_LOCK_REASON = 'initializing'

/** What Git prints when something else tries to remove the worktree. One line: Git keeps it as is. */
export const SESSION_WORKTREE_LOCK_REASON = `${SESSION_LOCK_PREFIX} a Session uses this worktree. Remove it from OpenWaggle (Settings > Worktrees, or the hive tool's worktree_remove), which checks that no Session needs it first.`

const WORKTREE_FIELD = 'worktree '
const LOCKED_FIELD = 'locked'

const logger = createLogger('worktree-session-lock')

/** Whether a lock reason, as Git records it, is the one OpenWaggle writes. */
export function isSessionLockReason(reason: string) {
  return reason.trim().startsWith(SESSION_LOCK_PREFIX)
}

function isReleasableBirthLockReason(reason: string) {
  return isSessionLockReason(reason) || reason.trim() === INITIALIZING_LOCK_REASON
}

/** The reason a `git worktree list --porcelain` field records a lock with, or null for another field. */
function lockReasonOfField(field: string) {
  if (field === LOCKED_FIELD) return ''
  return field.startsWith(`${LOCKED_FIELD} `) ? field.slice(LOCKED_FIELD.length + 1) : null
}

/** Whether a `git worktree list --porcelain` field records a lock other than OpenWaggle's own. */
export function isPersonLockField(field: string) {
  const reason = lockReasonOfField(field)
  return reason !== null && !isSessionLockReason(reason)
}

/**
 * Whether the worktree whose git dir is `gitDir` has a lock (`git worktree lock`, recorded in its
 * `locked` file) that is not OpenWaggle's own Session lock.
 */
export function hasPersonLock(gitDir: string) {
  return withFileSystem((fs) =>
    fs.readFileString(platformPath().join(gitDir, LOCKED_FIELD), 'utf8'),
  ).then(
    (reason) => !isSessionLockReason(reason),
    () => false,
  )
}

interface RegisteredLock {
  readonly path: string
  /** The lock reason, empty for a lock without one; null when the worktree is not locked. */
  readonly reason: string | null
}

/** Each registered worktree with its lock, from `git worktree list --porcelain -z`. */
function parseRegisteredLocks(stdout: string) {
  const entries: RegisteredLock[] = []
  for (const record of stdout.split('\0\0')) {
    let path = ''
    let reason: string | null = null
    for (const field of record.split('\0')) {
      if (field.startsWith(WORKTREE_FIELD)) path = field.slice(WORKTREE_FIELD.length)
      reason = lockReasonOfField(field) ?? reason
    }
    if (path) entries.push({ path, reason })
  }
  return entries
}

/**
 * The path as Git records it: its parent folder's real path and its own name, so a folder that is
 * gone still compares with Git's real path (macOS `/tmp` is `/private/tmp`).
 */
async function recordedForm(target: string) {
  const path = platformPath()
  const absolute = path.resolve(target)
  try {
    return path.join(await realPathOf(path.dirname(absolute)), path.basename(absolute))
  } catch {
    return absolute
  }
}

/** The lock Git records for the worktree at `worktreePath`, or undefined when it is not registered. */
async function registeredLockOf(projectPath: string, worktreePath: string) {
  const listed = await runGit(projectPath, ['worktree', 'list', '--porcelain', '-z'])
  if (listed.code !== 0) return undefined
  const entries = parseRegisteredLocks(listed.stdout)
  // Relative to the project, as Git (which runs there) reads it.
  const absolute = platformPath().resolve(projectPath, worktreePath)
  const spellings = new Set([absolute, await recordedForm(absolute)])
  const spelled = entries.find((entry) => spellings.has(entry.path))
  if (spelled) return spelled
  // Through a symbolic link somewhere else on the way: only a folder that is there can tell.
  for (const entry of entries) {
    if (await isSameFolder(entry.path, absolute)) return entry
  }
  return undefined
}

/**
 * Locks a worktree OpenWaggle made for a Session. A worktree already locked (by OpenWaggle, or by
 * a person, whose lock protects it as well) is left as it is. A failure is logged, never thrown:
 * the worktree works without the lock, it is only easier to delete by mistake.
 */
export async function lockSessionWorktree(projectPath: string, worktreePath: string) {
  const registered = await registeredLockOf(projectPath, worktreePath)
  if (registered?.reason !== null) return
  const locked = await runGit(projectPath, [
    'worktree',
    'lock',
    '--reason',
    SESSION_WORKTREE_LOCK_REASON,
    registered.path,
  ])
  if (locked.code !== 0) {
    logger.warn('Could not lock a Session worktree', {
      worktreePath,
      error: locked.stderr.trim(),
    })
  }
}

/**
 * Locks the worktree a Run is about to use when it has no lock yet: worktrees made before
 * OpenWaggle locked them get it on their next Run. Reads the worktree's own git dir, so it costs
 * one Git call when the lock is there.
 */
export async function ensureSessionWorktreeLocked(projectPath: string, worktreePath: string) {
  if (await pathNotFound(worktreePath).catch(() => true)) return
  const gitDir = await runGit(worktreePath, ['rev-parse', '--absolute-git-dir'])
  if (gitDir.code !== 0) return
  const lockFile = platformPath().join(gitDir.stdout.trim(), LOCKED_FIELD)
  if (!(await pathNotFound(lockFile).catch(() => false))) return
  await lockSessionWorktree(projectPath, worktreePath)
}

/**
 * Takes OpenWaggle's own lock off a worktree, for OpenWaggle's removal path. A person's lock stays.
 * Answers whether it took a lock off, so a removal that then fails can put it back.
 */
export async function unlockSessionWorktree(projectPath: string, worktreePath: string) {
  const registered = await registeredLockOf(projectPath, worktreePath)
  if (!registered || registered.reason === null || !isSessionLockReason(registered.reason)) {
    return false
  }
  const unlocked = await runGit(projectPath, ['worktree', 'unlock', registered.path])
  if (unlocked.code !== 0) {
    logger.warn('Could not unlock a Session worktree', {
      worktreePath,
      error: unlocked.stderr.trim(),
    })
    return false
  }
  return true
}

/**
 * Unlocks a worktree registration left behind by an aborted `git worktree add` (either Git's own
 * `"initializing"` lock or OpenWaggle's Session lock). Never touches a person's lock.
 */
export async function unlockAbortedBirthWorktree(projectPath: string, worktreePath: string) {
  const registered = await registeredLockOf(projectPath, worktreePath)
  if (
    !registered ||
    registered.reason === null ||
    !isReleasableBirthLockReason(registered.reason)
  ) {
    return false
  }
  const unlocked = await runGit(projectPath, ['worktree', 'unlock', registered.path])
  if (unlocked.code !== 0) {
    logger.warn('Could not unlock an aborted birth worktree', {
      worktreePath,
      error: unlocked.stderr.trim(),
    })
    return false
  }
  return true
}

/**
 * Before `git worktree prune`: it skips a locked registration, so the registration of a Session
 * worktree whose folder was deleted behind Git's back would stay, and `git worktree add` refuses
 * that path ("a missing but locked worktree"). OpenWaggle's lock (or a leftover Git `"initializing"`
 * lock) comes off every registration whose folder is gone, so prune clears them. A person's lock
 * stays, and so does every registration whose folder is there.
 */
export async function releaseLocksOfMissingWorktrees(projectPath: string) {
  const listed = await runGit(projectPath, ['worktree', 'list', '--porcelain', '-z'])
  if (listed.code !== 0) return
  const ours = parseRegisteredLocks(listed.stdout).filter(
    (entry) => entry.reason !== null && isReleasableBirthLockReason(entry.reason),
  )
  // Each unlock removes only that worktree's own `locked` file, so they can run together.
  await Promise.all(
    ours.map(async (entry) => {
      if (!(await pathNotFound(entry.path).catch(() => false))) return
      const unlocked = await runGit(projectPath, ['worktree', 'unlock', entry.path])
      if (unlocked.code !== 0) {
        logger.warn('Could not unlock a missing Session worktree', {
          worktreePath: entry.path,
          error: unlocked.stderr.trim(),
        })
      }
    }),
  )
}

/**
 * Runs OpenWaggle's own `git worktree remove` with its Session lock off, after OpenWaggle checked
 * that no Session needs the worktree. When Git refuses and the worktree is still there, the lock
 * goes back on.
 */
export async function withoutSessionLock<Result extends { readonly code: number }>(
  projectPath: string,
  worktreePath: string,
  remove: () => Promise<Result>,
) {
  const unlocked = await unlockSessionWorktree(projectPath, worktreePath)
  let removed = false
  try {
    const result = await remove()
    removed = result.code === 0
    return result
  } finally {
    // Also when the removal threw: a worktree that is still there keeps its lock.
    if (!removed && unlocked && (await pathExists(worktreePath))) {
      await lockSessionWorktree(projectPath, worktreePath)
    }
  }
}
