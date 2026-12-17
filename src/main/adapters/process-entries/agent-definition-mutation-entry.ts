/**
 * Creates, replaces or deletes one Agent definition in the directory this process was started in,
 * after checking that directory is the one the parent bound (agent-definition-bound-mutation.ts).
 * New content arrives on fd 3 and must match its digest; a replaced or deleted definition must
 * still be the file the parent authorized (identity and digest), or it is put back. Every failure
 * after the original was moved aside restores it, or says where it was kept. The main build emits
 * it as `AGENT_DEFINITION_MUTATION_FILE_NAME` (scripts/vite/main-worker-entries.ts); the parent
 * starts it by path with its job as data.
 *
 * Protocol: it writes `ready`, then waits for one line on stdin (the parent's validation).
 */
import crypto from 'node:crypto'
import fs from 'node:fs'
import { readChildScriptJob } from '../../child-script-job.ts'
import { isAgentDefinitionMutationJob } from '../../agents/agent-definition-mutation-job.ts'

const UNBOUND_DIRECTORY_EXIT_CODE = 73
const DESTINATION_EXISTS_EXIT_CODE = 74
const ORIGINAL_CHANGED_EXIT_CODE = 75
const SOURCE_CHANGED_EXIT_CODE = 76
const MUTATION_FAILED_EXIT_CODE = 77
const SOURCE_DESCRIPTOR = 3
const PENDING_MODE = 0o600
const COPY_FALLBACK_CODES = ['EPERM', 'ENOTSUP', 'EOPNOTSUPP', 'EXDEV']

const job = readChildScriptJob(isAgentDefinitionMutationJob)
const { destination, pending, displaced } = job

function identity(stats: fs.Stats) {
  return `${String(stats.dev)}:${String(stats.ino)}`
}

function digest(value: Buffer) {
  return crypto.createHash('sha256').update(value).digest('hex')
}

function errorCode(error: unknown) {
  return typeof error === 'object' && error !== null && 'code' in error ? error.code : undefined
}

function message(error: unknown) {
  return error instanceof Error ? error.message : String(error)
}

/** What this helper created and must clean up or put back. */
interface Owned {
  pending: boolean
  displaced: boolean
  /** `dev:ino` of the definition it installed, until the mutation is final. */
  installedIdentity: string | undefined
}

const owned: Owned = { pending: false, displaced: false, installedIdentity: undefined }

function installExclusive(source: string, target: string) {
  try {
    fs.linkSync(source, target)
  } catch (error) {
    const code = errorCode(error)
    if (typeof code !== 'string' || !COPY_FALLBACK_CODES.includes(code)) throw error
    fs.copyFileSync(source, target, fs.constants.COPYFILE_EXCL)
  }
}

function removePending() {
  if (!owned.pending) return
  try {
    fs.unlinkSync(pending)
  } catch (error) {
    if (errorCode(error) !== 'ENOENT') throw error
  }
}

function restoreDisplaced() {
  if (!owned.displaced) return
  const visible = fs.lstatSync(displaced)
  if (visible.isSymbolicLink() || !visible.isFile()) {
    throw new Error('Cannot safely restore displaced Agent definition.')
  }
  installExclusive(displaced, destination)
  fs.unlinkSync(displaced)
  owned.displaced = false
}

function recordInstalled() {
  owned.installedIdentity = identity(fs.statSync(destination))
}

function rollbackInstalled() {
  if (!owned.installedIdentity) return
  const visible = fs.lstatSync(destination)
  const current = fs.statSync(destination)
  if (
    visible.isSymbolicLink() ||
    !visible.isFile() ||
    identity(current) !== owned.installedIdentity ||
    digest(fs.readFileSync(destination)) !== job.sourceDigest
  ) {
    throw new Error('Cannot safely roll back installed Agent definition.')
  }
  fs.unlinkSync(destination)
  owned.installedIdentity = undefined
}

function destinationAbsent() {
  try {
    fs.lstatSync(destination)
    return false
  } catch (error) {
    if (errorCode(error) !== 'ENOENT') throw error
    return true
  }
}

/** Writes the new content to the pending file; false when it does not match its digest. */
function writePending() {
  const source = fs.readFileSync(SOURCE_DESCRIPTOR)
  if (digest(source) !== job.sourceDigest) return false
  const pendingHandle = fs.openSync(pending, 'wx', PENDING_MODE)
  owned.pending = true
  try {
    if (job.faultInjection === 'after-pending-open') {
      throw new Error('Injected pending-write failure.')
    }
    fs.writeFileSync(pendingHandle, source)
  } finally {
    fs.closeSync(pendingHandle)
  }
  return true
}

function create() {
  if (!destinationAbsent()) {
    process.exitCode = DESTINATION_EXISTS_EXIT_CODE
    return
  }
  installExclusive(pending, destination)
  recordInstalled()
  if (job.faultInjection === 'after-install') throw new Error('Injected post-install failure.')
  fs.unlinkSync(pending)
  owned.pending = false
  owned.installedIdentity = undefined
}

/** Whether the displaced file is the definition the parent authorized. */
function displacedIsAuthorized() {
  try {
    const visible = fs.lstatSync(displaced)
    const handle = fs.openSync(displaced, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW || 0))
    try {
      const stats = fs.fstatSync(handle)
      const current = fs.statSync(displaced)
      return (
        !visible.isSymbolicLink() &&
        stats.isFile() &&
        identity(visible) === job.expectedIdentity &&
        identity(stats) === job.expectedIdentity &&
        identity(current) === job.expectedIdentity &&
        digest(fs.readFileSync(handle)) === job.expectedDigest
      )
    } finally {
      fs.closeSync(handle)
    }
  } catch {
    return false
  }
}

function replaceOrDelete() {
  fs.renameSync(destination, displaced)
  owned.displaced = true
  if (!displacedIsAuthorized()) {
    try {
      restoreDisplaced()
      process.exitCode = ORIGINAL_CHANGED_EXIT_CODE
    } catch (error) {
      process.stderr.write(message(error))
      process.exitCode = MUTATION_FAILED_EXIT_CODE
    }
    return
  }
  if (job.faultInjection === 'after-displacement') {
    throw new Error('Injected post-displacement failure.')
  }
  if (job.faultInjection === 'occupy-destination') {
    fs.writeFileSync(destination, 'Concurrent definition.')
  }
  if (!destinationAbsent()) {
    throw new Error(
      `Agent definition destination was concurrently recreated; original is retained in ${displaced}.`,
    )
  }
  if (job.mode === 'replace') {
    installExclusive(pending, destination)
    recordInstalled()
    fs.unlinkSync(pending)
    owned.pending = false
    if (job.faultInjection === 'after-install') throw new Error('Injected post-install failure.')
  }
  fs.unlinkSync(displaced)
  owned.displaced = false
  owned.installedIdentity = undefined
}

/** Undoes what the mutation did and reports why it failed, and what could not be restored. */
function recover(error: unknown) {
  let restoration = owned.displaced ? `; original retained in ${displaced}` : ''
  try {
    rollbackInstalled()
    restoreDisplaced()
    restoration = ''
  } catch (restoreError) {
    restoration += `; restoration failed: ${message(restoreError)}`
  }
  process.stderr.write(message(error) + restoration)
  process.exitCode = MUTATION_FAILED_EXIT_CODE
}

function mutate() {
  try {
    if (job.mode !== 'delete' && !writePending()) {
      process.exitCode = SOURCE_CHANGED_EXIT_CODE
      return
    }
    if (job.mode === 'create') create()
    else replaceOrDelete()
  } catch (error) {
    recover(error)
  } finally {
    removePending()
  }
}

if (identity(fs.statSync('.')) !== job.expectedDirectory) {
  process.exit(UNBOUND_DIRECTORY_EXIT_CODE)
}
process.stdout.write('ready')
process.stdin.once('data', mutate)
process.stdin.resume()
