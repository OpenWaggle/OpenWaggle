/**
 * Pinned Node.js distribution download, SHA-256 verification, caching, and extraction for the
 * standalone Linux Session Host tarball (ADR 0095).
 *
 * Every archive is checked against its pinned SHA-256 from nodejs.org's `SHASUMS256.txt` before it
 * enters the cache, cached copies are re-verified on every build, and the build extracts a private
 * copy it verified after copying, never the shared cache file.
 */
import { execFile as execFileCallback } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import { createReadStream, createWriteStream } from 'node:fs'
import fs from 'node:fs/promises'
import path from 'node:path'
import { pipeline } from 'node:stream/promises'
import { promisify } from 'node:util'

const execFile = promisify(execFileCallback)

export const STANDALONE_HOST_NODE_VERSION = '26.15.0'
export const STANDALONE_HOST_ARCHES = ['x64', 'arm64'] as const
export type StandaloneHostArch = (typeof STANDALONE_HOST_ARCHES)[number]

export interface StandaloneNodeDistribution {
  readonly version: string
  readonly arch: StandaloneHostArch
  readonly fileName: string
  readonly url: string
  readonly sha256: string
}

/** Exact SHA-256 checksums from `https://nodejs.org/dist/v26.15.0/SHASUMS256.txt`. */
export const STANDALONE_HOST_NODE_DISTRIBUTIONS: Readonly<
  Record<StandaloneHostArch, StandaloneNodeDistribution>
> = {
  x64: {
    version: STANDALONE_HOST_NODE_VERSION,
    arch: 'x64',
    fileName: `node-v${STANDALONE_HOST_NODE_VERSION}-linux-x64.tar.xz`,
    url: `https://nodejs.org/dist/v${STANDALONE_HOST_NODE_VERSION}/node-v${STANDALONE_HOST_NODE_VERSION}-linux-x64.tar.xz`,
    sha256: '8cca2e7a67e8e7d21ba7929638b18c5ad1c77a3229c1105b687dd1522b7c3fc6',
  },
  arm64: {
    version: STANDALONE_HOST_NODE_VERSION,
    arch: 'arm64',
    fileName: `node-v${STANDALONE_HOST_NODE_VERSION}-linux-arm64.tar.xz`,
    url: `https://nodejs.org/dist/v${STANDALONE_HOST_NODE_VERSION}/node-v${STANDALONE_HOST_NODE_VERSION}-linux-arm64.tar.xz`,
    sha256: '9e5b85bcf94d014fa1790a3215f9d72974ad5832fa9f9b9459fa01d415fd30af',
  },
}

const DOWNLOAD_MAX_ATTEMPTS = 3
const DOWNLOAD_RETRY_BASE_MS = 2_000
/**
 * One attempt's whole budget, headers and body: the 30 MB archive takes seconds on a runner, so a
 * stalled connection fails the attempt and the next one starts instead of hanging the job.
 */
const DOWNLOAD_ATTEMPT_TIMEOUT_MS = 180_000
const HTTP_REQUEST_TIMEOUT = 408
const HTTP_TOO_MANY_REQUESTS = 429
const HTTP_SERVER_ERROR_FLOOR = 500
const TAR_EXTRACT_TIMEOUT_MS = 180_000
const PRIVATE_ARCHIVE_MODE = 0o600
const PRIVATE_COPY_ATTEMPTS = 2
const TAR_MAX_BUFFER_BYTES = 16 * 1024 * 1024
const NODE_PRUNED_ENTRIES = [
  'bin/npm',
  'bin/npx',
  'bin/corepack',
  'include',
  'lib',
  'share',
  'README.md',
  'CHANGELOG.md',
] as const

export function isStandaloneHostArch(value: string | undefined): value is StandaloneHostArch {
  return STANDALONE_HOST_ARCHES.some((arch) => arch === value)
}

export function defaultNodeCacheDirectory(projectRoot: string) {
  return path.join(projectRoot, 'node_modules', '.cache', 'openwaggle', 'standalone-host-node')
}

export function assertPinnedSha256(input: {
  readonly actualSha256: string
  readonly expectedSha256: string
  readonly label: string
}) {
  const actual = input.actualSha256.trim().toLowerCase()
  const expected = input.expectedSha256.trim().toLowerCase()
  if (actual !== expected) {
    throw new Error(`SHA-256 mismatch for ${input.label}: expected ${expected}, got ${actual}.`)
  }
}

export async function sha256File(filePath: string) {
  const hash = createHash('sha256')
  await pipeline(createReadStream(filePath), hash)
  return hash.digest('hex')
}

export async function verifyPinnedNodeArchive(
  filePath: string,
  distribution: StandaloneNodeDistribution,
) {
  const actualSha256 = await sha256File(filePath)
  assertPinnedSha256({
    actualSha256,
    expectedSha256: distribution.sha256,
    label: distribution.fileName,
  })
}

function isRetryableStatus(status: number) {
  return (
    status === HTTP_REQUEST_TIMEOUT ||
    status === HTTP_TOO_MANY_REQUESTS ||
    status >= HTTP_SERVER_ERROR_FLOOR
  )
}

async function sleepMs(durationMs: number) {
  await new Promise<void>((resolve) => {
    setTimeout(resolve, durationMs)
  })
}

export interface EnsureNodeArchiveOptions {
  readonly distribution: StandaloneNodeDistribution
  readonly cacheDirectory: string
  readonly fetchImpl?: typeof fetch
  readonly retryDelayMs?: number
  readonly attemptTimeoutMs?: number
}

/**
 * The body's chunks until `signal` aborts. Cancelling the reader ends a read that is waiting on a
 * stalled connection, which destroying a `Readable.from` stream does not.
 */
async function* abortableChunks(body: ReadableStream<Uint8Array>, signal: AbortSignal) {
  const reader = body.getReader()
  const cancel = () => {
    reader.cancel(signal.reason).catch(() => undefined)
  }
  signal.addEventListener('abort', cancel, { once: true })
  try {
    let chunk = await reader.read()
    while (!chunk.done) {
      signal.throwIfAborted()
      yield chunk.value
      chunk = await reader.read()
    }
    signal.throwIfAborted()
  } finally {
    signal.removeEventListener('abort', cancel)
    reader.releaseLock()
  }
}

async function downloadOnce(
  url: string,
  destinationPath: string,
  fetchImpl: typeof fetch,
  attemptTimeoutMs: number,
) {
  // Aborts the request and the body stream alike; an abort is retried like a network error.
  const signal = AbortSignal.timeout(attemptTimeoutMs)
  const response = await fetchImpl(url, { signal })
  if (!response.ok) {
    const error = Object.assign(
      new Error(
        `Failed to download ${url}: HTTP ${String(response.status)} ${response.statusText}`,
      ),
      { retryable: isRetryableStatus(response.status) },
    )
    throw error
  }
  if (response.body === null) {
    throw new Error(`Failed to download ${url}: response body was empty.`)
  }
  await pipeline(abortableChunks(response.body, signal), createWriteStream(destinationPath))
}

function isRetryableDownloadError(error: unknown) {
  if (typeof error === 'object' && error !== null && 'retryable' in error) {
    return error.retryable === true
  }
  return true
}

async function downloadVerifiedArchive(options: EnsureNodeArchiveOptions, cachePath: string) {
  const { distribution, cacheDirectory } = options
  const fetchImpl = options.fetchImpl ?? fetch
  const retryDelayMs = options.retryDelayMs ?? DOWNLOAD_RETRY_BASE_MS
  const attemptTimeoutMs = options.attemptTimeoutMs ?? DOWNLOAD_ATTEMPT_TIMEOUT_MS
  await fs.mkdir(cacheDirectory, { recursive: true })
  const partPath = path.join(
    cacheDirectory,
    `${distribution.fileName}.part-${String(process.pid)}-${randomUUID()}`,
  )
  try {
    for (let attempt = 1; attempt <= DOWNLOAD_MAX_ATTEMPTS; attempt += 1) {
      try {
        await downloadOnce(distribution.url, partPath, fetchImpl, attemptTimeoutMs)
        break
      } catch (error) {
        await fs.rm(partPath, { force: true }).catch(() => undefined)
        if (!isRetryableDownloadError(error) || attempt === DOWNLOAD_MAX_ATTEMPTS) {
          throw error
        }
        await sleepMs(retryDelayMs * attempt)
      }
    }
    await verifyPinnedNodeArchive(partPath, distribution)
    await fs.rename(partPath, cachePath)
    return cachePath
  } catch (error) {
    await fs.rm(partPath, { force: true }).catch(() => undefined)
    throw error
  }
}

/**
 * Returns the path to a verified cached archive of `distribution`, downloading it from nodejs.org
 * on a cache miss and refusing any SHA-256 mismatch of a download. A cached archive that no longer
 * matches (a damaged or replaced file) is deleted and downloaded again, and the download is
 * verified like any other.
 */
export async function ensurePinnedNodeArchive(options: EnsureNodeArchiveOptions) {
  const { distribution, cacheDirectory } = options
  const cachePath = path.join(cacheDirectory, distribution.fileName)
  const cached = await fs.access(cachePath).then(
    () => true,
    () => false,
  )
  if (!cached) return downloadVerifiedArchive(options, cachePath)
  try {
    await verifyPinnedNodeArchive(cachePath, distribution)
    return cachePath
  } catch (error) {
    console.warn(
      `${cachePath} does not match its pinned SHA-256; deleting it and downloading it again. ${error instanceof Error ? error.message : String(error)}`,
    )
    await fs.rm(cachePath, { force: true })
    return downloadVerifiedArchive(options, cachePath)
  }
}

/**
 * A private copy of the verified archive in `privateDirectory`, verified again after the copy, for
 * the build to extract. Extracting the cache file itself would read bytes another process could
 * replace between the check and the read; the copy is hashed after it is written and read by
 * nothing else. A copy that does not match means the cache changed meanwhile: it is checked (and
 * downloaded again if it no longer matches) and copied once more.
 */
export async function privatePinnedNodeArchive(
  options: EnsureNodeArchiveOptions & {
    readonly privateDirectory: string
    /** Copies the cache file; a test swaps it to change the cache between check and copy. */
    readonly copyFile?: (source: string, destination: string) => Promise<void>
  },
) {
  const privatePath = path.join(options.privateDirectory, options.distribution.fileName)
  const copyFile = options.copyFile ?? fs.copyFile
  for (let attempt = 1; ; attempt += 1) {
    const cachePath = await ensurePinnedNodeArchive(options)
    await copyFile(cachePath, privatePath)
    await fs.chmod(privatePath, PRIVATE_ARCHIVE_MODE)
    try {
      await verifyPinnedNodeArchive(privatePath, options.distribution)
      return privatePath
    } catch (error) {
      await fs.rm(privatePath, { force: true })
      if (attempt >= PRIVATE_COPY_ATTEMPTS) throw error
    }
  }
}

export async function extractPinnedNodeArchive(archivePath: string, targetDirectory: string) {
  await fs.mkdir(targetDirectory, { recursive: true })
  await execFile('tar', ['-xJf', archivePath, '--strip-components=1', '-C', targetDirectory], {
    timeout: TAR_EXTRACT_TIMEOUT_MS,
    maxBuffer: TAR_MAX_BUFFER_BYTES,
  })
}

/**
 * Removes build headers, npm/corepack tooling, man pages and Node's README and changelog from the
 * extracted Node tree after native modules have been compiled against its headers, leaving
 * `bin/node` and `LICENSE` (which the tarball must keep for Node's notices).
 */
export async function trimBundledNodeDirectory(nodeDirectory: string) {
  for (const relative of NODE_PRUNED_ENTRIES) {
    await fs.rm(path.join(nodeDirectory, relative), { recursive: true, force: true })
  }
}
