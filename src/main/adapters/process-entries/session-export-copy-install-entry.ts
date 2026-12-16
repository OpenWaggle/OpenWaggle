/**
 * Copies a session export artifact from fd 3 into the destination directory this process was
 * started in, after checking that directory is the one the parent bound
 * (filesystem-session-export-bound-installer.ts). The copy goes to an exclusive pending file, must
 * match its digest, and is linked or renamed into place only while the pending name is still that
 * file. The main build emits it as `SESSION_EXPORT_COPY_INSTALL_FILE_NAME`
 * (scripts/vite/main-worker-entries.ts); the parent starts it by path with its job as data.
 *
 * Protocol: it writes `ready`, then waits for one line on stdin (the parent's validation).
 */
import crypto from 'node:crypto'
import fs from 'node:fs'
import { readChildScriptJob } from '../../child-script-job.ts'
import { isSessionExportCopyInstallJob } from '../session-export-copy-install-job.ts'

const UNBOUND_DIRECTORY_EXIT_CODE = 73
const SOURCE_DESCRIPTOR = 3
const PENDING_MODE = 0o600
const COPY_CHUNK_BYTES = 64 * 1024

const job = readChildScriptJob(isSessionExportCopyInstallJob)
const { pendingName, destinationName } = job

function sameEntry(left: fs.BigIntStats, right: fs.BigIntStats) {
  return left.dev === right.dev && left.ino === right.ino
}

/** Copies fd 3 into `pendingFd` and returns the SHA-256 (hex) of what it copied. */
function copySource(pendingFd: number) {
  const digest = crypto.createHash('sha256')
  const buffer = Buffer.allocUnsafe(COPY_CHUNK_BYTES)
  while (true) {
    const bytesRead = fs.readSync(SOURCE_DESCRIPTOR, buffer, 0, buffer.length, null)
    if (bytesRead === 0) break
    digest.update(buffer.subarray(0, bytesRead))
    let offset = 0
    while (offset < bytesRead) {
      offset += fs.writeSync(pendingFd, buffer, offset, bytesRead - offset)
    }
  }
  return digest.digest('hex')
}

/** Removes the pending file only while the name is still the file this helper created. */
function removePending(pendingIdentity: fs.BigIntStats | undefined) {
  try {
    const namedIdentity = fs.lstatSync(pendingName, { bigint: true })
    if (pendingIdentity && sameEntry(pendingIdentity, namedIdentity)) fs.unlinkSync(pendingName)
  } catch (error) {
    if (
      typeof error !== 'object' ||
      error === null ||
      !('code' in error) ||
      error.code !== 'ENOENT'
    ) {
      throw error
    }
  }
}

function install() {
  let pendingFd: number | undefined
  let pendingIdentity: fs.BigIntStats | undefined
  try {
    pendingFd = fs.openSync(
      pendingName,
      fs.constants.O_CREAT | fs.constants.O_EXCL | fs.constants.O_NOFOLLOW | fs.constants.O_RDWR,
      PENDING_MODE,
    )
    pendingIdentity = fs.fstatSync(pendingFd, { bigint: true })
    const digest = copySource(pendingFd)
    fs.fsyncSync(pendingFd)
    if (digest !== job.expectedDigest) throw new Error('artifact digest mismatch')
    if (!sameEntry(pendingIdentity, fs.statSync(pendingName, { bigint: true }))) {
      throw new Error('pending artifact identity changed')
    }
    if (job.mode === 'overwrite') {
      fs.renameSync(pendingName, destinationName)
    } else {
      fs.linkSync(pendingName, destinationName)
      fs.unlinkSync(pendingName)
    }
  } finally {
    if (pendingFd !== undefined) fs.closeSync(pendingFd)
    removePending(pendingIdentity)
  }
}

const directory = fs.statSync('.', { bigint: true })
if (`${String(directory.dev)}:${String(directory.ino)}` !== job.expectedDirectory) {
  process.exit(UNBOUND_DIRECTORY_EXIT_CODE)
}
process.stdout.write('ready')
process.stdin.once('data', install)
