/**
 * Reads, writes, removes or lists one owned file in the protected credential directory this
 * process was started in, after checking that directory is the one the parent bound
 * (profile-credential-owned-files.ts). A write takes its content from fd 3 and never replaces a
 * file; an unlink first moves the file aside and removes it only when it is still the file the
 * parent identified, putting anything else back. The main build emits it as
 * `PROFILE_CREDENTIAL_OWNED_FILE_NAME` (scripts/vite/main-worker-entries.ts); the parent starts it
 * by path with its job as data.
 *
 * Protocol: it writes `ready`, waits for one line on stdin (the parent's validation), then writes
 * `\nresult=<base64 JSON>` (a read's record, a list's names) or an empty result.
 */
import crypto from 'node:crypto'
import fs from 'node:fs'
import { readChildScriptJob } from '../../child-script-job.ts'
import {
  isOwnedFileJob,
  OWNED_FILE_MISSING_EXIT_CODE,
  type OwnedFileJob,
} from '../../session-host/profile-credential-owned-file-job.ts'

const UNBOUND_DIRECTORY_EXIT_CODE = 73
const NOT_A_FILE_EXIT_CODE = 74
const OPERATION_FAILED_EXIT_CODE = 75
const DISPLACED_NOT_RESTORED_EXIT_CODE = 77
const SOURCE_DESCRIPTOR = 3
const OWNED_FILE_MODE = 0o600
const READ_FLAGS =
  fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW || 0) | (fs.constants.O_NONBLOCK || 0)

const job = readChildScriptJob(isOwnedFileJob)

function identity(stats: fs.Stats) {
  return `${String(stats.dev)}:${String(stats.ino)}`
}

function sha256(content: Buffer) {
  return crypto.createHash('sha256').update(content).digest('hex')
}

function encodedResult(value: unknown) {
  return Buffer.from(JSON.stringify(value)).toString('base64')
}

function readOwned(name: string) {
  const descriptor = fs.openSync(name, READ_FLAGS)
  try {
    const entry = fs.fstatSync(descriptor)
    if (!entry.isFile()) process.exit(NOT_A_FILE_EXIT_CODE)
    const content = fs.readFileSync(descriptor)
    return encodedResult({
      content: content.toString('base64'),
      identity: `${identity(entry)}:${sha256(content)}`,
    })
  } finally {
    fs.closeSync(descriptor)
  }
}

/** `dev:ino:sha256` of the displaced file, or undefined when it is not a regular file. */
function displacedIdentity(displaced: string) {
  let descriptor: number | undefined
  try {
    descriptor = fs.openSync(displaced, READ_FLAGS)
    const entry = fs.fstatSync(descriptor)
    return entry.isFile() ? `${identity(entry)}:${sha256(fs.readFileSync(descriptor))}` : undefined
  } catch {
    return undefined
  } finally {
    if (descriptor !== undefined) fs.closeSync(descriptor)
  }
}

function unlinkOwned({ name, displaced, expectedIdentity }: OwnedFileJob) {
  fs.renameSync(name, displaced)
  const entry = fs.lstatSync(displaced)
  const actualIdentity =
    entry.isFile() && !entry.isSymbolicLink() ? displacedIdentity(displaced) : undefined
  if (!entry.isFile() || entry.isSymbolicLink() || actualIdentity !== expectedIdentity) {
    if (fs.existsSync(name)) {
      process.exitCode = DISPLACED_NOT_RESTORED_EXIT_CODE
    } else {
      fs.linkSync(displaced, name)
      fs.unlinkSync(displaced)
      process.exitCode = NOT_A_FILE_EXIT_CODE
    }
    return undefined
  }
  fs.unlinkSync(displaced)
  return ''
}

/** The operation's result, or undefined when it ended without one (its exit code says why). */
function runOperation() {
  if (job.operation === 'write') {
    fs.writeFileSync(job.name, fs.readFileSync(SOURCE_DESCRIPTOR), {
      flag: 'wx',
      mode: OWNED_FILE_MODE,
    })
    return ''
  }
  if (job.operation === 'read') return readOwned(job.name)
  if (job.operation === 'unlink') return unlinkOwned(job)
  return encodedResult(
    fs
      .readdirSync('.')
      .filter((entry) => entry.startsWith(job.prefix) && entry.endsWith(job.suffix)),
  )
}

if (identity(fs.statSync('.')) !== job.expectedDirectory) {
  process.exit(UNBOUND_DIRECTORY_EXIT_CODE)
}
process.stdout.write('ready')
process.stdin.once('data', () => {
  try {
    const result = runOperation()
    if (result !== undefined) process.stdout.write(`\nresult=${result}`)
  } catch (error) {
    if (typeof error === 'object' && error !== null && 'code' in error && error.code === 'ENOENT') {
      process.exitCode = OWNED_FILE_MISSING_EXIT_CODE
    } else {
      process.stderr.write(error instanceof Error ? error.message : String(error))
      process.exitCode = OPERATION_FAILED_EXIT_CODE
    }
  }
})
process.stdin.resume()
