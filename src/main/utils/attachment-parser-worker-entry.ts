/**
 * The attachment parser worker. The main build emits it beside the main bundle as
 * `ATTACHMENT_PARSER_WORKER_FILE_NAME` (scripts/vite/main-worker-entries.ts), and
 * attachment-parser-worker.ts starts it by path with one `AttachmentParseJob` as `workerData`. It
 * answers with one `{ ok, text }` or `{ ok, error }` message.
 */
import { parentPort, workerData } from 'node:worker_threads'
import { isAttachmentParseJob } from './attachment-parser-job'
import { parseAttachment } from './attachment-parser'

async function parseJob() {
  if (!isAttachmentParseJob(workerData)) {
    throw new Error('Attachment parser worker received an invalid job.')
  }
  return parseAttachment(workerData)
}

function startAttachmentParserWorker() {
  const port = parentPort
  if (port === null) throw new Error('The attachment parser runs only as a worker thread.')
  void parseJob().then(
    (text) => port.postMessage({ ok: true, text }),
    (error: unknown) =>
      port.postMessage({
        ok: false,
        error: error instanceof Error ? error.message : String(error),
      }),
  )
}

startAttachmentParserWorker()
