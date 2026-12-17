/**
 * Creates, replaces or removes the CLI shim in the command directory this process was started in,
 * after checking that directory is the one the parent pinned (cli-shim-mutation-runner.ts). The
 * main build emits it as `CLI_SHIM_MUTATION_FILE_NAME` (scripts/vite/main-worker-entries.ts); the
 * parent starts it by path with its job as data.
 *
 * New bytes arrive through inherited fd 3, never through a path that an untrusted peer can swap.
 * Create uses hard-link no-replace semantics. Replace atomically preserves the current target in a
 * private recovery directory, then installs no-replace; the bounded gap favors retaining raced-in
 * user data over path continuity because standard Node exposes no pathname compare-and-swap. Every
 * cleanup checks the inode it created before unlinking, so hostile replacements are not deleted.
 *
 * Protocol: it writes `ready\n` and waits for a line on stdin; a replace or remove then writes
 * `validated\n` and `displaced\n`, each followed by another wait for the parent's release.
 */
import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { readChildScriptJob } from '../../child-script-job.ts'
import { isCliShimMutationJob } from '../../services/cli-shim-mutation-job.ts'

const UNBOUND_DIRECTORY_EXIT_CODE = 73
const MUTATION_FAILED_EXIT_CODE = 74
const INTERRUPTED_EXIT_CODE = 128
const EXECUTABLE_MODE = 0o755
const RECOVERY_DIRECTORY_MODE = 0o700
const SOURCE_DESCRIPTOR = 3
const STDIN_DESCRIPTOR = 0
const READ_CHUNK_BYTES = 64 * 1024
const NEWLINE = 10

const job = readChildScriptJob(isCliShimMutationJob)
const { target, pendingName } = job
const noFollow = fs.constants.O_NOFOLLOW || 0

/** What this helper created, and what it keeps for recovery instead of removing. */
interface MutationState {
  pendingIdentity: string | undefined
  pendingDigest: string | undefined
  pendingHandle: number | undefined
  recoveryIdentity: string | undefined
  commitIdentity: string | undefined
  retainRecovery: boolean
  retainCommit: boolean
  recoveryRoot: string | undefined
  recoveryRootIdentity: string | undefined
  recoveryName: string | undefined
  commitName: string | undefined
}

const state: MutationState = {
  pendingIdentity: undefined,
  pendingDigest: undefined,
  pendingHandle: undefined,
  recoveryIdentity: undefined,
  commitIdentity: undefined,
  retainRecovery: false,
  retainCommit: false,
  recoveryRoot: undefined,
  recoveryRootIdentity: undefined,
  recoveryName: undefined,
  commitName: undefined,
}

function identity(stats: fs.Stats) {
  return `${String(stats.dev)}:${String(stats.ino)}`
}

function errorCode(error: unknown) {
  return typeof error === 'object' && error !== null && 'code' in error ? error.code : undefined
}

function message(error: unknown) {
  return error instanceof Error ? error.message : String(error)
}

function sha256(content: Buffer) {
  return crypto.createHash('sha256').update(content).digest('hex')
}

function pathIdentity(name: string | undefined) {
  if (name === undefined) return undefined
  try {
    return identity(fs.lstatSync(name))
  } catch (error) {
    if (errorCode(error) === 'ENOENT') return undefined
    throw error
  }
}

function unlinkOwned(name: string | undefined, ownedIdentity: string | undefined) {
  if (name && ownedIdentity && pathIdentity(name) === ownedIdentity) fs.unlinkSync(name)
}

function prepareRecoveryRoot() {
  const recoveryRoot = fs.mkdtempSync('.openwaggle-cli-recovery-')
  state.recoveryRoot = recoveryRoot
  fs.chmodSync(recoveryRoot, RECOVERY_DIRECTORY_MODE)
  state.recoveryRootIdentity = pathIdentity(recoveryRoot)
  state.recoveryName = `${recoveryRoot}/authorized`
  state.commitName = `${recoveryRoot}/displaced`
  return { recoveryName: state.recoveryName, commitName: state.commitName }
}

function removeRecoveryRoot() {
  if (
    state.retainCommit ||
    state.retainRecovery ||
    !state.recoveryRootIdentity ||
    pathIdentity(state.recoveryRoot) !== state.recoveryRootIdentity ||
    state.recoveryRoot === undefined
  ) {
    return
  }
  try {
    fs.rmdirSync(state.recoveryRoot)
  } catch (error) {
    if (errorCode(error) !== 'ENOTEMPTY') throw error
  }
}

function cleanupPending() {
  if (state.pendingHandle !== undefined) {
    fs.closeSync(state.pendingHandle)
    state.pendingHandle = undefined
  }
  unlinkOwned(pendingName, state.pendingIdentity)
  if (!state.retainCommit) unlinkOwned(state.commitName, state.commitIdentity)
  if (!state.retainRecovery) unlinkOwned(state.recoveryName, state.recoveryIdentity)
  removeRecoveryRoot()
}

function readDescriptor(descriptor: number) {
  const chunks: Buffer[] = []
  const buffer = Buffer.allocUnsafe(READ_CHUNK_BYTES)
  while (true) {
    const bytes = fs.readSync(descriptor, buffer, 0, buffer.length, null)
    if (bytes === 0) break
    chunks.push(Buffer.from(buffer.subarray(0, bytes)))
  }
  return Buffer.concat(chunks)
}

/** Blocks until the parent releases the next step with a newline on stdin. */
function waitForRelease() {
  const byte = Buffer.allocUnsafe(1)
  while (fs.readSync(STDIN_DESCRIPTOR, byte, 0, 1, null) !== 0) {
    if (byte[0] === NEWLINE) return
  }
  throw new Error('CLI shim mutation authorization closed early.')
}

function validatePending() {
  if (state.pendingHandle === undefined) throw new Error('Pending CLI shim identity changed.')
  const stats = fs.fstatSync(state.pendingHandle)
  if (
    !stats.isFile() ||
    identity(stats) !== state.pendingIdentity ||
    pathIdentity(pendingName) !== state.pendingIdentity
  ) {
    throw new Error('Pending CLI shim identity changed.')
  }
  const readHandle = fs.openSync(pendingName, fs.constants.O_RDONLY | noFollow)
  try {
    const readStats = fs.fstatSync(readHandle)
    const digest = sha256(readDescriptor(readHandle))
    if (identity(readStats) !== state.pendingIdentity || digest !== state.pendingDigest) {
      throw new Error('Pending CLI shim content changed.')
    }
  } finally {
    fs.closeSync(readHandle)
  }
}

function linkTarget(name: string) {
  const handle = fs.openSync(target, fs.constants.O_RDONLY | noFollow)
  try {
    const stats = fs.fstatSync(handle)
    if (!stats.isFile()) throw new Error('CLI target is not a regular file.')
    const sourceIdentity = identity(stats)
    fs.linkSync(target, name)
    return sourceIdentity
  } finally {
    fs.closeSync(handle)
  }
}

function validateTarget(
  linkName: string,
  linkedIdentity: string,
  targetState: 'linked' | 'absent',
) {
  const handle = fs.openSync(linkName, fs.constants.O_RDONLY | noFollow)
  try {
    const stats = fs.fstatSync(handle)
    const targetIdentity = pathIdentity(target)
    if (
      !stats.isFile() ||
      identity(stats) !== job.expectedIdentity ||
      linkedIdentity !== job.expectedIdentity ||
      pathIdentity(linkName) !== job.expectedIdentity ||
      (targetState === 'linked'
        ? targetIdentity !== job.expectedIdentity
        : targetIdentity !== undefined)
    ) {
      throw new Error('CLI target identity changed.')
    }
    if (sha256(readDescriptor(handle)) !== job.expectedDigest) {
      throw new Error('CLI target content changed.')
    }
  } finally {
    fs.closeSync(handle)
  }
}

function restoreNoReplace(name: string | undefined, ownedIdentity: string) {
  if (name === undefined || pathIdentity(name) !== ownedIdentity) return false
  try {
    fs.linkSync(name, target)
  } catch (error) {
    if (errorCode(error) === 'EEXIST') return false
    throw error
  }
  if (pathIdentity(target) !== ownedIdentity) return false
  unlinkOwned(name, ownedIdentity)
  return true
}

/**
 * Puts the file kept at `name` back at the target unless the target already holds it: `restored`
 * when the target holds it, `retained` when it is still only at `name` (so the error names it and
 * cleanup leaves it), `lost` otherwise.
 */
function recoverFrom(name: string | undefined, ownedIdentity: string) {
  if (pathIdentity(target) === ownedIdentity) return 'restored'
  if (restoreNoReplace(name, ownedIdentity)) return 'restored'
  return pathIdentity(name) === ownedIdentity ? 'retained' : 'lost'
}

function retainedError(error: unknown, description: string, name: string | undefined) {
  return new Error(
    `${message(error)} The ${description} remains recoverable at ${path.resolve(name ?? '')}.`,
  )
}

function recoverMutation(error: unknown) {
  if (state.commitIdentity) {
    const outcome = recoverFrom(state.commitName, state.commitIdentity)
    if (outcome === 'restored') return error
    state.retainCommit = outcome === 'retained'
    if (state.retainCommit) return retainedError(error, 'preserved target', state.commitName)
  }
  if (state.recoveryIdentity) {
    const outcome = recoverFrom(state.recoveryName, state.recoveryIdentity)
    if (outcome === 'restored') return error
    state.retainRecovery = outcome === 'retained'
    if (state.retainRecovery) return retainedError(error, 'managed target', state.recoveryName)
  }
  return error
}

/** Writes the new shim from fd 3 to an exclusive pending file and records what it wrote. */
function writePending() {
  const pendingHandle = fs.openSync(
    pendingName,
    fs.constants.O_WRONLY | fs.constants.O_CREAT | fs.constants.O_EXCL | noFollow,
    EXECUTABLE_MODE,
  )
  state.pendingHandle = pendingHandle
  state.pendingIdentity = identity(fs.fstatSync(pendingHandle))
  const content = readDescriptor(SOURCE_DESCRIPTOR)
  state.pendingDigest = sha256(content)
  fs.writeFileSync(pendingHandle, content)
  fs.fchmodSync(pendingHandle, EXECUTABLE_MODE)
  fs.fsyncSync(pendingHandle)
}

function installPending(failure: string) {
  validatePending()
  fs.linkSync(pendingName, target)
  if (pathIdentity(target) !== state.pendingIdentity) throw new Error(failure)
}

function replaceOrRemove() {
  const { recoveryName, commitName } = prepareRecoveryRoot()
  state.recoveryIdentity = linkTarget(recoveryName)
  validateTarget(recoveryName, state.recoveryIdentity, 'linked')
  process.stdout.write('validated\n')
  waitForRelease()

  fs.renameSync(target, commitName)
  state.commitIdentity = pathIdentity(commitName)
  if (!state.commitIdentity) throw new Error('CLI target displacement disappeared.')
  validateTarget(commitName, state.commitIdentity, 'absent')
  process.stdout.write('displaced\n')
  waitForRelease()
  if (job.mode === 'replace') installPending('Replaced CLI shim identity changed.')
}

for (const signal of ['SIGHUP', 'SIGINT', 'SIGTERM'] as const) {
  process.on(signal, () => {
    recoverMutation(new Error('CLI shim mutation was interrupted.'))
    cleanupPending()
    process.exit(INTERRUPTED_EXIT_CODE)
  })
}

if (identity(fs.statSync('.')) !== job.expectedDirectory) {
  process.exit(UNBOUND_DIRECTORY_EXIT_CODE)
}
try {
  if (job.mode !== 'remove') writePending()
  process.stdout.write('ready\n')
  waitForRelease()
  if (job.mode === 'create') installPending('Created CLI shim identity changed.')
  else replaceOrRemove()
} catch (error) {
  process.stderr.write(message(recoverMutation(error)))
  process.exitCode = MUTATION_FAILED_EXIT_CODE
} finally {
  cleanupPending()
}
