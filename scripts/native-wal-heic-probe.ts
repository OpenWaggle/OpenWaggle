import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import os from 'node:os'
import path from 'node:path'
import { Worker } from 'node:worker_threads'
import {
  betterSqlitePathFrom,
  SQLITE_WAL_CHECKPOINT_WORKER_FILE_NAME,
  WAL_CHECKPOINT_CLOSE_MESSAGE,
  walCheckpointReply,
  type WalCheckpointJob,
} from '../src/main/adapters/sqlite-wal-checkpoint-job'
import {
  HEIC_DECODE_WORKER_FILE_NAME,
  heicDecodeReply,
  resolveHeicDecoderFiles,
  type HeicDecodeJob,
} from '../src/main/utils/heic-decode-job'
import {
  WORKTREE_SPACE_CANCEL_FLAG_BYTES,
  WORKTREE_SPACE_CLOSE_MESSAGE,
  WORKTREE_SPACE_WORKER_FILE_NAME,
  worktreeSpaceWorkerReply,
  type WorktreeSpaceMeasureRequest,
} from '../src/main/adapters/worktree-space-worker-job'

/**
 * The packaged probe's checks of the WAL checkpoint and HEIC decode worker entries
 * (process-entries/sqlite-wal-checkpoint-worker-entry.ts and heic-decode-worker-entry.ts, as the
 * main build emits them): each runs its real work from the main build's directory, loading its
 * packages as the app does.
 */

/** How long the checkpoint entry gets to open the database, checkpoint it and close. */
export const WAL_CHECKPOINT_PROBE_TIMEOUT_MS = 15_000
/** How long the HEIC entry gets to load libheif's wasm and decode the probe image. */
export const HEIC_DECODE_PROBE_TIMEOUT_MS = 30_000
/** How long the worktree space entry gets to measure one temporary probe folder. */
export const WORKTREE_SPACE_PROBE_TIMEOUT_MS = 15_000
const WORKTREE_SPACE_PROBE_BYTES = 16_384

/** The 8x8 HEIC among the parser probe documents, the smallest file the format allows. */
export const HEIC_PROBE_FILE = 'sample.heic'
const HEIC_PROBE_SIDE = 8
/** The probe image's pixels, its exact size, so the limit check runs and lets it through. */
export const HEIC_PROBE_PIXELS = HEIC_PROBE_SIDE * HEIC_PROBE_SIDE
const RGBA_CHANNELS = 4
/** Enough pages in the WAL that the checkpoint has real work. */
const WAL_PROBE_ROWS = 4
/** Longer than the probe, so the entry runs only its first checkpoint. */
const WAL_PROBE_INTERVAL_MS = 60_000

/** The part of better-sqlite3 the probe uses to leave frames in a WAL. */
interface ProbeDatabase {
  exec(source: string): unknown
  pragma(source: string): unknown
  close(): unknown
}

type ProbeDatabaseConstructor = new (filename: string) => ProbeDatabase

function isProbeDatabaseConstructor(value: unknown): value is ProbeDatabaseConstructor {
  return typeof value === 'function'
}

/** Runs one worker until `settle` resolves or rejects, or until the deadline; always stops it. */
async function runWorker<T>(
  worker: Worker,
  timeoutMs: number,
  timeoutMessage: string,
  settle: (resolve: (value: T) => void, reject: (error: Error) => void) => void,
) {
  let deadline: ReturnType<typeof setTimeout> | undefined
  try {
    return await new Promise<T>((resolve, reject) => {
      deadline = setTimeout(() => reject(new Error(timeoutMessage)), timeoutMs)
      worker.once('error', reject)
      settle(resolve, reject)
    })
  } finally {
    clearTimeout(deadline)
    await worker.terminate()
  }
}

/** A WAL database whose connection stays open, so its frames stay in the WAL for the entry. */
function openWalDatabase(betterSqlitePath: string, databasePath: string) {
  const Database: unknown = createRequire(betterSqlitePath)(betterSqlitePath)
  if (!isProbeDatabaseConstructor(Database)) throw new Error('better-sqlite3 is not a constructor.')
  const database = new Database(databasePath)
  database.pragma('journal_mode = WAL')
  database.pragma('wal_autocheckpoint = 0')
  database.exec('CREATE TABLE probe (body BLOB NOT NULL)')
  for (let row = 0; row < WAL_PROBE_ROWS; row += 1) {
    database.exec('INSERT INTO probe (body) VALUES (zeroblob(4096))')
  }
  return database
}

/**
 * Starts the checkpoint entry on a temporary WAL database with the better-sqlite3 the main build
 * loads, and checks it reports a PASSIVE checkpoint that moved pages, then closes on request.
 */
export async function assertWalCheckpointWorkerEntryCheckpoints(
  entryPath: string,
  betterSqlitePath: string,
  timeoutMs: number = WAL_CHECKPOINT_PROBE_TIMEOUT_MS,
) {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'openwaggle-wal-probe-'))
  const databasePath = path.join(directory, 'probe.sqlite')
  let database: ReturnType<typeof openWalDatabase> | undefined
  try {
    database = openWalDatabase(betterSqlitePath, databasePath)
    const job = {
      databasePath,
      intervalMs: WAL_PROBE_INTERVAL_MS,
      betterSqlitePath,
    } satisfies WalCheckpointJob
    const worker = new Worker(path.resolve(entryPath), { workerData: job })
    await runWorker<void>(
      worker,
      timeoutMs,
      `WAL checkpoint worker entry did not checkpoint and close within ${timeoutMs} ms.`,
      (resolve, reject) => {
        let closing = false
        worker.on('message', (message: unknown) => {
          const reply = walCheckpointReply(message)
          if (reply?.type === 'ready' && reply.pages > 0) {
            closing = true
            worker.postMessage(WAL_CHECKPOINT_CLOSE_MESSAGE)
            return
          }
          reject(
            new Error(`WAL checkpoint worker entry: unexpected reply ${JSON.stringify(message)}.`),
          )
        })
        worker.once('exit', (code) => {
          if (closing && code === 0) {
            resolve()
            return
          }
          reject(new Error(`WAL checkpoint worker entry exited with code ${code} before closing.`))
        })
      },
    )
  } finally {
    database?.close()
    await rm(directory, { recursive: true, force: true })
  }
}

/**
 * Starts the HEIC entry on the probe image with the decoder files the main build resolves, and
 * checks it answers with the image's RGBA pixels.
 */
export async function assertHeicDecodeWorkerEntryDecodes(
  entryPath: string,
  job: HeicDecodeJob,
  timeoutMs: number = HEIC_DECODE_PROBE_TIMEOUT_MS,
) {
  const worker = new Worker(path.resolve(entryPath), { workerData: job })
  const reply = await runWorker<unknown>(
    worker,
    timeoutMs,
    `HEIC decode worker entry did not answer within ${timeoutMs} ms.`,
    (resolve, reject) => {
      worker.once('exit', (code) => {
        reject(new Error(`HEIC decode worker entry exited with code ${code} before answering.`))
      })
      worker.once('message', resolve)
    },
  )
  const decoded = heicDecodeReply(reply)
  const pixels = HEIC_PROBE_SIDE * HEIC_PROBE_SIDE * RGBA_CHANNELS
  if (
    !decoded?.ok ||
    decoded.width !== HEIC_PROBE_SIDE ||
    decoded.height !== HEIC_PROBE_SIDE ||
    decoded.data.byteLength !== pixels
  ) {
    const received = decoded?.ok ? `${decoded.width}x${decoded.height}` : JSON.stringify(decoded)
    throw new Error(`HEIC decode worker entry: expected an 8x8 image, got ${received}.`)
  }
}

/** The main build's directory, and the probe documents with the HEIC image. */
interface WalHeicProbe {
  readonly mainDirectory: string
  readonly parserFixtures: string
}

/** The file the main bundle runs from, so packages resolve from `mainDirectory` as in the app. */
function mainFile(probe: WalHeicProbe) {
  return path.join(probe.mainDirectory, 'index.js')
}

/** The checkpoint entry in `mainDirectory`, with the better-sqlite3 the main bundle there loads. */
export function assertWalCheckpointEntryInMainDirectory(probe: WalHeicProbe, timeoutMs: number) {
  return assertWalCheckpointWorkerEntryCheckpoints(
    path.join(probe.mainDirectory, SQLITE_WAL_CHECKPOINT_WORKER_FILE_NAME),
    betterSqlitePathFrom(mainFile(probe)),
    timeoutMs,
  )
}

/** The HEIC entry in `mainDirectory`, with the decoder files the main bundle there resolves. */
export async function assertHeicDecodeEntryInMainDirectory(probe: WalHeicProbe, timeoutMs: number) {
  await assertHeicDecodeWorkerEntryDecodes(
    path.join(probe.mainDirectory, HEIC_DECODE_WORKER_FILE_NAME),
    {
      bytes: await readFile(path.join(probe.parserFixtures, HEIC_PROBE_FILE)),
      files: resolveHeicDecoderFiles(mainFile(probe)),
      maxPixels: HEIC_PROBE_PIXELS,
    },
    timeoutMs,
  )
}

/** Starts the worktree space worker entry on a temporary folder and checks its measurement. */
export async function assertWorktreeSpaceEntryInMainDirectory(
  probe: WalHeicProbe,
  timeoutMs: number = WORKTREE_SPACE_PROBE_TIMEOUT_MS,
) {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'openwaggle-worktree-space-probe-'))
  try {
    await writeFile(path.join(directory, 'sample.bin'), Buffer.alloc(WORKTREE_SPACE_PROBE_BYTES, 1))
    const entryPath = path.join(probe.mainDirectory, WORKTREE_SPACE_WORKER_FILE_NAME)
    const worker = new Worker(path.resolve(entryPath))
    const bytes = await runWorker<number>(
      worker,
      timeoutMs,
      `Worktree space worker entry did not answer within ${timeoutMs} ms.`,
      (resolve, reject) => {
        const request: WorktreeSpaceMeasureRequest = {
          id: 1,
          root: directory,
          cancelFlag: new SharedArrayBuffer(WORKTREE_SPACE_CANCEL_FLAG_BYTES),
        }
        worker.once('exit', (code) => {
          reject(
            new Error(`Worktree space worker entry exited with code ${code} before answering.`),
          )
        })
        worker.on('message', (message: unknown) => {
          const reply = worktreeSpaceWorkerReply(message)
          if (reply?.id === request.id && reply.ok) {
            worker.postMessage(WORKTREE_SPACE_CLOSE_MESSAGE)
            resolve(reply.bytes)
            return
          }
          reject(
            new Error(`Worktree space worker entry: unexpected reply ${JSON.stringify(message)}.`),
          )
        })
        worker.postMessage(request)
      },
    )
    if (bytes < WORKTREE_SPACE_PROBE_BYTES) {
      throw new Error(
        `Worktree space worker entry: expected at least ${WORKTREE_SPACE_PROBE_BYTES} bytes, got ${bytes}.`,
      )
    }
  } finally {
    await rm(directory, { recursive: true, force: true })
  }
}
