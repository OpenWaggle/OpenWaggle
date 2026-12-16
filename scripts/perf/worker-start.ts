/**
 * Worker start hot path of ADR 0083: the time from a launcher's factory call to the worker's
 * answer, for the attachment parser (a tiny RTF) and the HEIC decoder (bytes it refuses at once),
 * started through the launchers the app uses on Node.
 *
 *   bun scripts/perf/worker-start-entries.ts <dir>
 *   bun scripts/node-script-bundle.ts --run scripts/perf/worker-start.ts --entries <dir>
 *     [--runs 40] [--out <file.json>]
 *
 * The first command emits the two worker entries into `<dir>` as the main build does. The second
 * prints p50 and p95 per worker. Compare two builds by running each side's bundle in turns on the
 * same machine.
 */
import '../../src/main/install-node-platform-services'
import { writeFile } from 'node:fs/promises'
import path from 'node:path'
import { parseArgs } from 'node:util'
import { ATTACHMENT } from '../../src/shared/constants/resource-limits'
import {
  ATTACHMENT_PARSER_WORKER_FILE_NAME,
  type AttachmentParserKind,
} from '../../src/main/utils/attachment-parser-job'
import {
  attachmentParserWorkerFactory,
  runAttachmentParserWorker,
} from '../../src/main/utils/attachment-parser-worker'
import {
  HEIC_DECODE_WORKER_FILE_NAME,
  resolveHeicDecoderFiles,
} from '../../src/main/utils/heic-decode-job'
import { heicDecodeWorkerFactory } from '../../src/main/utils/heic-image-conversion'
import { quantile } from './lib/perf-stats'

const DEFAULT_RUNS = 40
const WARM_UP_RUNS = 3
const DECIMAL = 10
const P50 = 0.5
const P95 = 0.95
const ROUNDING = 100
const USAGE_EXIT_CODE = 2
const TINY_RTF = '{\\rtf1\\ansi hello}'
/** Bytes the decoder refuses as soon as it has loaded: the start is all that is timed. */
const NOT_A_HEIC = new TextEncoder().encode('not a heic')

const { values } = parseArgs({
  options: {
    entries: { type: 'string' },
    runs: { type: 'string' },
    out: { type: 'string' },
  },
})

async function parserStart(directory: string) {
  const factory = attachmentParserWorkerFactory(
    path.join(directory, ATTACHMENT_PARSER_WORKER_FILE_NAME),
  )
  const kind: AttachmentParserKind = 'rtf'
  const startedAt = performance.now()
  await runAttachmentParserWorker(
    { kind, buffer: Buffer.from(TINY_RTF) },
    new AbortController().signal,
    factory,
  )
  return performance.now() - startedAt
}

function heicStart(directory: string) {
  const factory = heicDecodeWorkerFactory(path.join(directory, HEIC_DECODE_WORKER_FILE_NAME))
  const job = {
    bytes: NOT_A_HEIC,
    files: resolveHeicDecoderFiles(path.join(process.cwd(), 'package.json')),
    maxPixels: ATTACHMENT.MAX_HEIC_IMAGE_PIXELS,
  }
  const startedAt = performance.now()
  return new Promise<number>((resolve, reject) => {
    const worker = factory(job)
    worker.once('message', () => {
      const elapsed = performance.now() - startedAt
      void worker.terminate().then(() => resolve(elapsed), reject)
    })
    worker.once('error', reject)
  })
}

function round(value: number | null) {
  return value === null ? null : Math.round(value * ROUNDING) / ROUNDING
}

async function measure(directory: string, runs: number) {
  const samples: Record<string, number[]> = { parser: [], heic: [] }
  for (let run = 0; run < runs + WARM_UP_RUNS; run += 1) {
    const parser = await parserStart(directory)
    const heic = await heicStart(directory)
    if (run < WARM_UP_RUNS) continue
    samples.parser?.push(parser)
    samples.heic?.push(heic)
  }
  for (const [name, times] of Object.entries(samples)) {
    console.log(
      `${name}: p50 ${String(round(quantile(times, P50)))} ms, p95 ${String(round(quantile(times, P95)))} ms`,
    )
  }
  if (values.out !== undefined) await writeFile(values.out, JSON.stringify(samples))
}

if (values.entries !== undefined) {
  await measure(
    path.resolve(values.entries),
    values.runs === undefined ? DEFAULT_RUNS : Number.parseInt(values.runs, DECIMAL),
  )
} else {
  console.error('Usage: worker-start.ts --entries <dir> [--runs n] [--out file]')
  process.exitCode = USAGE_EXIT_CODE
}
