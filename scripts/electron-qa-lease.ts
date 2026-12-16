import { randomUUID } from 'node:crypto'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { isMatching, P } from '@diegogbrisa/ts-match'
import lockfile from 'proper-lockfile'
import { scriptEnv } from './support/env'

const QA_PROFILE_PREFIX = 'openwaggle-qa-profile-'
const QA_ARTIFACT_PREFIX = 'openwaggle-qa-evidence-'
const QA_LEASE_CANDIDATE_PREFIX = 'openwaggle-qa-lease-candidate-'
/**
 * The lease must be machine-wide. An agent's shell has TMPDIR set to its own Session scratch
 * directory, so a lease there would let two Sessions both "hold" the port; the Host's temp
 * directory, preserved in OPENWAGGLE_HOST_TMPDIR, is shared.
 */
export function qaSharedTemporaryDirectory(environment: NodeJS.ProcessEnv = process.env) {
  return scriptEnv(environment).OPENWAGGLE_HOST_TMPDIR || os.tmpdir()
}
const QA_SHARED_TEMPORARY_DIRECTORY = qaSharedTemporaryDirectory()

/** One lease per CDP port, so each hidden QA app on the machine holds its own. */
export function qaLeaseDirectory(port: number, root = QA_SHARED_TEMPORARY_DIRECTORY) {
  return path.join(root, `openwaggle-qa-${port}.lease`)
}
const QA_LEASE_METADATA = 'metadata.json'
const QA_LEASE_VERSION = 1
const CLEANUP_RETRY_COUNT = 10
const CLEANUP_RETRY_DELAY_MS = 100
const LEASE_LOCK_STALE_MS = 60_000
const LEASE_LOCK_UPDATE_MS = 15_000
const LEASE_LOCK_RETRIES = 20
const LEASE_LOCK_RETRY_MIN_MS = 20
const LEASE_LOCK_RETRY_MAX_MS = 250
const JSON_INDENT_SPACES = 2
const QA_PROFILE_REMOVE_OPTIONS = {
  force: true,
  maxRetries: CLEANUP_RETRY_COUNT,
  recursive: true,
  retryDelay: CLEANUP_RETRY_DELAY_MS,
} as const

const leaseMetadataPattern = {
  version: P.literal(QA_LEASE_VERSION),
  launcherPid: P.integer,
  port: P.integer,
  profilePath: P.string,
  artifactsPath: P.string,
  projectPath: P.string,
}

export interface QaLeaseMetadata {
  readonly version: typeof QA_LEASE_VERSION
  readonly launcherPid: number
  readonly port: number
  readonly profilePath: string
  readonly artifactsPath: string
  readonly projectPath: string
}

export interface QaLease {
  readonly metadata: QaLeaseMetadata
  readonly directory: string
  readonly automationIdentity: string
}

/** The port is taken: a live launcher holds its lease, or another process listens on it. */
export class QaSlotBusyError extends Error {}

function errorCode(error: unknown) {
  if (typeof error !== 'object' || error === null || !('code' in error)) return null
  return typeof error.code === 'string' ? error.code : null
}

export function parseQaLeaseMetadata(value: unknown) {
  if (!isMatching(leaseMetadataPattern, value)) return null
  if (value.launcherPid <= 0 || value.port <= 0) return null
  return value
}

/**
 * Whether a QA profile or artifact path is one a launcher created, so stale-lease recovery may
 * remove it. They live in the shared directory with the lease, so any Session or terminal can
 * recover a lease that a crashed launcher in another Session left behind.
 */
export function isOwnedQaTemporaryPath(
  candidate: string,
  prefix: string,
  root = QA_SHARED_TEMPORARY_DIRECTORY,
) {
  const resolvedCandidate = path.resolve(candidate)
  return (
    path.dirname(resolvedCandidate) === path.resolve(root) &&
    path.basename(resolvedCandidate).startsWith(prefix)
  )
}

export function isProcessAlive(pid: number) {
  try {
    process.kill(pid, 0)
    return true
  } catch (error) {
    return errorCode(error) !== 'ESRCH'
  }
}

async function readLeaseMetadata(directory: string) {
  const raw: unknown = JSON.parse(
    await fs.readFile(path.join(directory, QA_LEASE_METADATA), 'utf8'),
  )
  return parseQaLeaseMetadata(raw)
}

/** The lease on a port, or null when no launcher has one. Invalid metadata throws. */
export async function readQaLease(port: number) {
  const directory = qaLeaseDirectory(port)
  const text = await fs
    .readFile(path.join(directory, QA_LEASE_METADATA), 'utf8')
    .catch((error: unknown) => {
      if (errorCode(error) === 'ENOENT') return null
      throw error
    })
  if (text === null) return null
  const raw: unknown = JSON.parse(text)
  const metadata = parseQaLeaseMetadata(raw)
  if (metadata === null) {
    throw new Error(`QA lease metadata is invalid. Inspect the lease: ${directory}`)
  }
  return { directory, metadata }
}

async function withLeaseMutationLock<T>(leaseDirectory: string, operation: () => Promise<T>) {
  const release = await lockfile.lock(leaseDirectory, {
    realpath: false,
    stale: LEASE_LOCK_STALE_MS,
    update: LEASE_LOCK_UPDATE_MS,
    retries: {
      retries: LEASE_LOCK_RETRIES,
      minTimeout: LEASE_LOCK_RETRY_MIN_MS,
      maxTimeout: LEASE_LOCK_RETRY_MAX_MS,
      randomize: true,
    },
  })
  try {
    return await operation()
  } finally {
    await release()
  }
}

/**
 * Removes a lease whose launcher is gone, with its profile, and throws `QaSlotBusyError` for one
 * that is held. A lease counts as held while its launcher's PID is alive. A PID proves little,
 * though: after a reboot, or once a launcher was killed, it can belong to any process. So a caller
 * that knows a lease is abandoned names it by `abandonedProfilePath`, which no two leases share:
 * that lease is removed whatever its PID is now, and a lease another launcher took since is held.
 */
async function recoverStaleLeaseUnderLock(leaseDirectory: string, abandonedProfilePath?: string) {
  const leaseStats = await fs.lstat(leaseDirectory).catch((error: unknown) => {
    if (errorCode(error) === 'ENOENT') return null
    throw error
  })
  if (leaseStats === null) return
  if (!leaseStats.isDirectory() || leaseStats.isSymbolicLink()) {
    throw new Error(`QA lease path is not a real directory: ${leaseDirectory}`)
  }

  const metadata = await readLeaseMetadata(leaseDirectory)
  if (metadata === null) {
    throw new Error(
      `QA lease metadata is invalid. Inspect the lease before removing it: ${leaseDirectory}`,
    )
  }
  const held =
    abandonedProfilePath === undefined
      ? isProcessAlive(metadata.launcherPid)
      : metadata.profilePath !== abandonedProfilePath
  if (held) {
    throw new QaSlotBusyError(
      `Hidden Electron QA is already owned by launcher PID ${metadata.launcherPid} on port ${metadata.port}.`,
    )
  }
  if (!isOwnedQaTemporaryPath(metadata.profilePath, QA_PROFILE_PREFIX)) {
    throw new Error(`Refusing to remove an untrusted stale QA profile: ${metadata.profilePath}`)
  }

  const quarantineDirectory = `${leaseDirectory}.stale-${randomUUID()}`
  await fs.rename(leaseDirectory, quarantineDirectory)
  const quarantinedMetadata = await readLeaseMetadata(quarantineDirectory)
  if (quarantinedMetadata?.launcherPid !== metadata.launcherPid) {
    throw new Error(`Stale QA lease changed while it was being quarantined: ${leaseDirectory}`)
  }
  await fs.rm(metadata.profilePath, QA_PROFILE_REMOVE_OPTIONS)
  await fs.rm(quarantineDirectory, { force: true, recursive: true })
  console.info(`[electron-qa] recovered stale lease from launcher PID ${metadata.launcherPid}`)
}

export function recoverStaleQaLease(leaseDirectory: string, abandonedProfilePath?: string) {
  return withLeaseMutationLock(leaseDirectory, () =>
    recoverStaleLeaseUnderLock(leaseDirectory, abandonedProfilePath),
  )
}

/** Takes the lease on one port, or throws `QaSlotBusyError` when a live launcher holds it. */
export function acquireQaLease(projectPath: string, port: number) {
  const leaseDirectory = qaLeaseDirectory(port)
  return withLeaseMutationLock(leaseDirectory, async () => {
    await recoverStaleLeaseUnderLock(leaseDirectory)
    const profilePath = await fs.mkdtemp(
      path.join(QA_SHARED_TEMPORARY_DIRECTORY, QA_PROFILE_PREFIX),
    )
    const artifactsPath = await fs.mkdtemp(
      path.join(QA_SHARED_TEMPORARY_DIRECTORY, QA_ARTIFACT_PREFIX),
    )
    const candidateDirectory = await fs.mkdtemp(
      path.join(QA_SHARED_TEMPORARY_DIRECTORY, QA_LEASE_CANDIDATE_PREFIX),
    )
    const metadata = {
      version: QA_LEASE_VERSION,
      launcherPid: process.pid,
      port,
      profilePath,
      artifactsPath,
      projectPath,
    } satisfies QaLeaseMetadata

    try {
      await fs.writeFile(
        path.join(candidateDirectory, QA_LEASE_METADATA),
        `${JSON.stringify(metadata, null, JSON_INDENT_SPACES)}\n`,
        'utf8',
      )
      await fs.rename(candidateDirectory, leaseDirectory)
      return {
        metadata,
        directory: leaseDirectory,
        automationIdentity: randomUUID(),
      }
    } catch (error) {
      await Promise.all([
        fs.rm(candidateDirectory, { force: true, recursive: true }),
        fs.rm(profilePath, QA_PROFILE_REMOVE_OPTIONS),
        fs.rm(artifactsPath, { force: true, recursive: true }),
      ])
      throw error
    }
  })
}

/**
 * Removes the launcher's profile and its lease. The profile is this launcher's alone. The lease
 * directory is not: once something took this launcher for dead and removed its lease, the port's
 * lease is gone or another launcher's, and it is left as it is.
 */
export function releaseQaLease(lease: QaLease) {
  return withLeaseMutationLock(lease.directory, async () => {
    if (!isOwnedQaTemporaryPath(lease.metadata.profilePath, QA_PROFILE_PREFIX)) {
      throw new Error(`Refusing to remove an untrusted QA profile: ${lease.metadata.profilePath}`)
    }
    await fs.rm(lease.metadata.profilePath, QA_PROFILE_REMOVE_OPTIONS)
    const currentMetadata = await readLeaseMetadata(lease.directory).catch(() => null)
    if (currentMetadata?.profilePath !== lease.metadata.profilePath) return
    await fs.rm(lease.directory, { force: true, recursive: true })
  })
}
