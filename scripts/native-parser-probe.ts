import { readFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { Worker } from 'node:worker_threads'
import {
  ATTACHMENT_PARSER_WORKER_FILE_NAME,
  attachmentParseReply,
  type AttachmentParseReply,
  type AttachmentParseJob,
  type AttachmentParserKind,
} from '../src/main/utils/attachment-parser-job'
import { OCR_TESSERACT_WORKER_FILE_NAME } from '../src/main/utils/ocr-tesseract-worker'
import {
  assertBoundEntriesRefuseUnboundDirectory,
  assertEmbeddingEntryAnswers,
  assertPackageRunnerProbeRuns,
  BOUND_ENTRY_PROBE_TIMEOUT_MS,
  EMBEDDING_ENTRY_PROBE_TIMEOUT_MS,
  PACKAGE_RUNNER_PROBE_TIMEOUT_MS,
} from './native-child-script-probe'
import { BOUND_ENTRY_PROBE_FILES } from './native-child-script-probe-jobs'
import {
  assertMainLazyModulesLoad,
  LAZY_MODULES_PROBE_TIMEOUT_MS,
} from './native-lazy-module-probe'
import { assertOcrWorkerEntryStarts, OCR_WORKER_START_TIMEOUT_MS } from './native-ocr-probe'
import {
  assertHeicDecodeEntryInMainDirectory,
  assertWalCheckpointEntryInMainDirectory,
  assertWorktreeSpaceEntryInMainDirectory,
  HEIC_DECODE_PROBE_TIMEOUT_MS,
  WAL_CHECKPOINT_PROBE_TIMEOUT_MS,
  WORKTREE_SPACE_PROBE_TIMEOUT_MS,
} from './native-wal-heic-probe'

/** The checked-in documents the probe parses, one per parser package, under the project root. */
export const PARSER_PROBE_FIXTURES = ['tests', 'fixtures', 'attachments', 'parser-probe'] as const

/** How long one parse gets: well under a second each on a recent Mac. */
export const PARSER_PROBE_TIMEOUT_MS = 30_000

const PROBE_TEXT = 'OpenWaggle parser probe'
const PROBE_TEXT_LIMIT = 10_000
/** Above the probe image's 8 pixels; its case lowers `maxImagePixels` below them instead. */
const PROBE_PIXEL_LIMIT = 1_000_000
/** No probe job reaches OCR (it needs language data from the network), so none creates this. */
const UNUSED_OCR_CACHE_PATH = path.join(os.tmpdir(), 'openwaggle-parser-probe-ocr-cache')

/**
 * The probe's arguments for a packaged app: the main build's output inside its `app.asar`, where the
 * worker entries are, and this checkout's probe documents.
 */
export function packagedWorkerEntriesProbeArgs(
  asarPath: string,
  projectRoot: string,
  platform: NodeJS.Platform = process.platform,
) {
  const platformPath = platform === 'win32' ? path.win32 : path.posix
  return [
    platformPath.join(asarPath, 'out', 'main'),
    platformPath.join(projectRoot, ...PARSER_PROBE_FIXTURES),
  ] as const
}

interface ParserProbeCase {
  readonly kind: AttachmentParserKind
  readonly file: string
  /** The text the parse returns, or the start of the error it reports. */
  readonly expected: { readonly text: string } | { readonly error: string }
  readonly maxImagePixels?: number
}

/**
 * One job per package the parser loads from `node_modules`: jszip (odt), mammoth (docx), unpdf
 * (pdf, ESM-only) and sharp (its native binary refuses an image above its pixel limit). OCR needs
 * language data from the network, so the OCR worker entry gets its own start check instead.
 */
const PARSER_PROBE_CASES: readonly ParserProbeCase[] = [
  { kind: 'rtf', file: 'sample.rtf', expected: { text: PROBE_TEXT } },
  { kind: 'odt', file: 'sample.odt', expected: { text: PROBE_TEXT } },
  { kind: 'docx', file: 'sample.docx', expected: { text: PROBE_TEXT } },
  { kind: 'pdf', file: 'sample.pdf', expected: { text: PROBE_TEXT } },
  {
    kind: 'image',
    file: 'sample.png',
    expected: { error: 'Input image exceeds pixel limit' },
    maxImagePixels: 1,
  },
]

async function parseWithEntry(entryPath: string, job: AttachmentParseJob, timeoutMs: number) {
  const worker = new Worker(path.resolve(entryPath), { workerData: job })
  let deadline: ReturnType<typeof setTimeout> | undefined
  try {
    return await new Promise<AttachmentParseReply>((resolve, reject) => {
      deadline = setTimeout(() => {
        reject(
          new Error(`Parser worker entry did not answer a ${job.kind} job in ${timeoutMs} ms.`),
        )
      }, timeoutMs)
      worker.once('error', reject)
      worker.once('exit', (code) => {
        reject(new Error(`Parser worker entry exited with code ${code} on a ${job.kind} job.`))
      })
      worker.once('message', (message: unknown) => {
        const reply = attachmentParseReply(message)
        if (reply === undefined) reject(new Error('Parser worker entry sent an invalid reply.'))
        else resolve(reply)
      })
    })
  } finally {
    clearTimeout(deadline)
    await worker.terminate()
  }
}

function assertParseReply(probe: ParserProbeCase, reply: AttachmentParseReply) {
  const passed =
    'text' in probe.expected
      ? reply.ok && reply.text === probe.expected.text
      : !reply.ok && reply.error.startsWith(probe.expected.error)
  if (!passed) {
    throw new Error(
      `Parser worker entry: the ${probe.kind} probe expected ${JSON.stringify(probe.expected)}, ` +
        `got ${JSON.stringify(reply)}.`,
    )
  }
}

/**
 * Starts the attachment parser worker entry (src/main/adapters/process-entries/attachment-parser-worker-entry.ts, as
 * the main build emits it) on each probe document, so every parser package it loads by `import()`
 * is loaded from where the entry is, as in the app.
 */
export async function assertParserWorkerEntryParses(
  entryPath: string,
  fixturesDirectory: string,
  timeoutMs: number = PARSER_PROBE_TIMEOUT_MS,
) {
  for (const probe of PARSER_PROBE_CASES) {
    const job = {
      kind: probe.kind,
      buffer: await readFile(path.join(fixturesDirectory, probe.file)),
      maxExtractedTextChars: PROBE_TEXT_LIMIT,
      maxImagePixels: probe.maxImagePixels ?? PROBE_PIXEL_LIMIT,
      maxOcrImagePixels: PROBE_PIXEL_LIMIT,
      ocrCachePath: UNUSED_OCR_CACHE_PATH,
      ocrWorkerPath: path.join(path.dirname(entryPath), OCR_TESSERACT_WORKER_FILE_NAME),
    } satisfies AttachmentParseJob
    assertParseReply(probe, await parseWithEntry(entryPath, job, timeoutMs))
  }
}

/**
 * The worker and child script entries in `mainDirectory` the packaged probe starts, the documents
 * it parses, and the plain Node that runs the entry a user's Node runs.
 */
export interface MainWorkerEntriesProbe {
  readonly mainDirectory: string
  readonly parserFixtures: string
  readonly nodeExecutable: string
}

/** One worker entry check of the packaged probe, and the longest its own deadlines let it take. */
interface WorkerEntryProbeStage {
  readonly name: string
  readonly timeoutMs: number
  readonly run: (probe: MainWorkerEntriesProbe) => Promise<void>
}

/**
 * The packaged probe's worker entry checks, run in order. Each declares its deadline here, so the
 * total below grows with every stage added.
 */
export const WORKER_ENTRY_PROBE_STAGES: readonly WorkerEntryProbeStage[] = [
  {
    name: 'OCR worker entry start',
    timeoutMs: OCR_WORKER_START_TIMEOUT_MS,
    run: (probe) =>
      assertOcrWorkerEntryStarts(
        path.join(probe.mainDirectory, OCR_TESSERACT_WORKER_FILE_NAME),
        OCR_WORKER_START_TIMEOUT_MS,
      ),
  },
  {
    name: 'attachment parser worker entry, a document per parser package',
    timeoutMs: PARSER_PROBE_CASES.length * PARSER_PROBE_TIMEOUT_MS,
    run: (probe) =>
      assertParserWorkerEntryParses(
        path.join(probe.mainDirectory, ATTACHMENT_PARSER_WORKER_FILE_NAME),
        probe.parserFixtures,
        PARSER_PROBE_TIMEOUT_MS,
      ),
  },
  {
    name: 'WAL checkpoint worker entry, a PASSIVE checkpoint of a temporary WAL database',
    timeoutMs: WAL_CHECKPOINT_PROBE_TIMEOUT_MS,
    run: (probe) => assertWalCheckpointEntryInMainDirectory(probe, WAL_CHECKPOINT_PROBE_TIMEOUT_MS),
  },
  {
    name: 'HEIC decode worker entry, an 8x8 HEIC',
    timeoutMs: HEIC_DECODE_PROBE_TIMEOUT_MS,
    run: (probe) => assertHeicDecodeEntryInMainDirectory(probe, HEIC_DECODE_PROBE_TIMEOUT_MS),
  },
  {
    name: 'worktree space worker entry, measuring a temporary folder',
    timeoutMs: WORKTREE_SPACE_PROBE_TIMEOUT_MS,
    run: (probe) => assertWorktreeSpaceEntryInMainDirectory(probe, WORKTREE_SPACE_PROBE_TIMEOUT_MS),
  },
  {
    name: 'bound child script entries, each refusing a directory it was not bound to',
    timeoutMs: BOUND_ENTRY_PROBE_FILES.length * BOUND_ENTRY_PROBE_TIMEOUT_MS,
    run: (probe) =>
      assertBoundEntriesRefuseUnboundDirectory(probe.mainDirectory, BOUND_ENTRY_PROBE_TIMEOUT_MS),
  },
  {
    name: 'Session embedding entry, answering a request for a model that is not there',
    timeoutMs: EMBEDDING_ENTRY_PROBE_TIMEOUT_MS,
    run: (probe) =>
      assertEmbeddingEntryAnswers(probe.mainDirectory, EMBEDDING_ENTRY_PROBE_TIMEOUT_MS),
  },
  {
    // Not a worker entry, but a file of the main directory the app loads by path all the same.
    name: 'main lazy modules, each required from the main directory',
    timeoutMs: LAZY_MODULES_PROBE_TIMEOUT_MS,
    run: (probe) => Promise.resolve().then(() => assertMainLazyModulesLoad(probe.mainDirectory)),
  },
  {
    name: 'MCP package-runner probe, run by plain Node from outside app.asar',
    timeoutMs: PACKAGE_RUNNER_PROBE_TIMEOUT_MS,
    run: (probe) =>
      assertPackageRunnerProbeRuns(
        probe.mainDirectory,
        probe.nodeExecutable,
        PACKAGE_RUNNER_PROBE_TIMEOUT_MS,
      ),
  },
]

/**
 * The longest the worker entries' checks can take: the sum of the stages' deadlines. A caller's
 * outer limit must exceed it, so a slow stage fails with the probe's message naming it, not a bare
 * kill.
 */
export const WORKER_ENTRIES_PROBE_TIMEOUT_MS = WORKER_ENTRY_PROBE_STAGES.reduce(
  (total, stage) => total + stage.timeoutMs,
  0,
)

/** Runs every worker entry check (`WORKER_ENTRY_PROBE_STAGES`) on the entries in `probe`. */
export async function assertMainWorkerEntriesStart(probe: MainWorkerEntriesProbe) {
  for (const stage of WORKER_ENTRY_PROBE_STAGES) await stage.run(probe)
}
