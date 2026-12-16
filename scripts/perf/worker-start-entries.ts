/**
 * Emits the attachment parser and HEIC decode worker entries into a folder, as the main build does,
 * for scripts/perf/worker-start.ts to start: `bun scripts/perf/worker-start-entries.ts <dir>`.
 */
import path from 'node:path'
import {
  ATTACHMENT_PARSER_WORKER_ENTRY,
  buildMainWorkerEntry,
  HEIC_DECODE_WORKER_ENTRY,
} from '../vite/main-worker-entries'

const USAGE_EXIT_CODE = 2
const directory = process.argv.at(-1)

if (directory === undefined || directory.endsWith('.ts')) {
  console.error('Usage: worker-start-entries.ts <dir>')
  process.exitCode = USAGE_EXIT_CODE
} else {
  await buildMainWorkerEntry(ATTACHMENT_PARSER_WORKER_ENTRY, path.resolve(directory))
  await buildMainWorkerEntry(HEIC_DECODE_WORKER_ENTRY, path.resolve(directory))
}
