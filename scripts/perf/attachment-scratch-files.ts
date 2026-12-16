/**
 * Attachment, scratch folder and embedding model file hot paths of ADR 0083, timed on Node as the
 * Session Host runs them: preparing and hydrating a batch of attachments, a pasted image upload and
 * a named copy, Session scratch folder creation and its sweep, and the embedding model file check.
 *
 *   bun scripts/node-script-bundle.ts --run scripts/perf/attachment-scratch-files.ts
 *     [--runs 200] [--out <file.json>]
 *
 * It prints p50 and p95 per operation and writes every sample to `--out`. Compare two builds by
 * bundling this script on each and running the bundles in turns on the same machine.
 */
import '../../src/main/install-node-platform-services'
import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { parseArgs } from 'node:util'
import { SessionEmbeddingModelFiles } from '../../src/main/adapters/session-embedding-model-files'
import { appPaths } from '../../src/main/desktop-shell/app-paths'
import { hydrateAttachmentSources } from '../../src/main/utils/attachment-hydration'
import {
  appendImageUploadPart,
  beginImageUpload,
  completeImageUpload,
} from '../../src/main/utils/attachment-image-upload'
import { prepareAttachmentFiles } from '../../src/main/utils/attachment-preparation'
import {
  configurePreparedAttachmentRegistry,
  rememberPreparedAttachment,
} from '../../src/main/utils/attachment-registry'
import { writeNamedTempAttachment } from '../../src/main/utils/attachment-temp-directory'
import { prepareSessionScratchDirectory } from '../../src/main/utils/session-scratch-directory'
import { sweepSessionScratchDirectories } from '../../src/main/utils/session-scratch-sweep'
import { quantile } from './lib/perf-stats'

const DEFAULT_RUNS = 200
const WARM_UP_RUNS = 5
const DECIMAL = 10
const P50 = 0.5
const P95 = 0.95
const ROUNDING = 1000
const KIBIBYTE = 1024
const TEXT_FILE_BYTES = 32 * KIBIBYTE
const COPY_ONLY_FILE_BYTES = 256 * KIBIBYTE
const BATCH_TEXT_FILES = 2
const BATCH_COPY_ONLY_FILES = 3
const UPLOAD_PART_BYTES = 256 * KIBIBYTE
const UPLOAD_PARTS = 4
const SCRATCH_DIRECTORIES_PER_SWEEP = 20
const MODEL_FILES = 5
const MODEL_FILE_BYTES = 4 * KIBIBYTE
const HOUR_MS = 60 * 60 * 1000
/** Sweeps judge a directory stale an hour after its last use; this is past that. */
const SWEEP_LATER_MS = 2 * HOUR_MS
/** A sweep run is twenty prepares and the sweep: run it a tenth as often. */
const SWEEP_RUN_DIVISOR = 10
/** Fixture bytes cycle through a prime, so no two files share their content by accident. */
const BYTE_CYCLE = 251
const COPY_ONLY_SEED = 3
const UPLOAD_SEED = 5
const MODEL_SEED = 7
const SHA256_HEX_CHARACTERS = 64

const { values } = parseArgs({
  options: {
    runs: { type: 'string' },
    out: { type: 'string' },
  },
})

const runs = values.runs === undefined ? DEFAULT_RUNS : Number.parseInt(values.runs, DECIMAL)

async function time(count: number, operation: (index: number) => Promise<unknown>) {
  for (let index = 0; index < WARM_UP_RUNS; index += 1) await operation(-1 - index)
  const samples: number[] = []
  for (let index = 0; index < count; index += 1) {
    const started = performance.now()
    await operation(index)
    samples.push(performance.now() - started)
  }
  return samples
}

function rounded(value: number | null) {
  return value === null ? null : Math.round(value * ROUNDING) / ROUNDING
}

function bytesOf(size: number, seed: number) {
  const bytes = new Uint8Array(size)
  for (let index = 0; index < size; index += 1) bytes[index] = (index * seed) % BYTE_CYCLE
  return bytes
}

async function attachmentFixture(root: string) {
  const directory = path.join(root, 'project')
  await mkdir(directory, { recursive: true })
  const entries: { readonly path: string }[] = []
  for (let index = 0; index < BATCH_TEXT_FILES; index += 1) {
    const file = path.join(directory, `notes-${index}.txt`)
    await writeFile(file, 'a line of text\n'.repeat(TEXT_FILE_BYTES / 'a line of text\n'.length))
    entries.push({ path: file })
  }
  for (let index = 0; index < BATCH_COPY_ONLY_FILES; index += 1) {
    const file = path.join(directory, `data-${index}.bin`)
    await writeFile(file, bytesOf(COPY_ONLY_FILE_BYTES, index + COPY_ONLY_SEED))
    entries.push({ path: file })
  }
  return { directory, entries }
}

async function modelFixture(root: string) {
  const downloads = path.join(root, 'models')
  const modelDirectory = path.join(downloads, 'perf', 'model')
  await mkdir(modelDirectory, { recursive: true })
  const files = Array.from({ length: MODEL_FILES }, (_, index) => ({
    path: `file-${index}.bin`,
    sha256: '0'.repeat(SHA256_HEX_CHARACTERS),
    bytes: MODEL_FILE_BYTES,
  }))
  for (const file of files) {
    await writeFile(path.join(modelDirectory, file.path), bytesOf(file.bytes, MODEL_SEED))
  }
  await writeFile(path.join(modelDirectory, 'openwaggle-model-manifest.json'), '{}\n')
  return { downloads, files }
}

async function measure(root: string) {
  const userData = path.join(root, 'user-data')
  await mkdir(userData, { recursive: true })
  // The Host's userData, which Electron would answer.
  Reflect.set(appPaths, 'userData', () => userData)
  configurePreparedAttachmentRegistry(userData)

  const { directory, entries } = await attachmentFixture(root)
  const prepare = () =>
    prepareAttachmentFiles({
      baseDirectory: directory,
      entries,
      allowedRoots: [directory],
      forChat: true,
    })
  const prepared = await prepare()
  for (const attachment of prepared) await rememberPreparedAttachment(attachment, attachment.path)
  const hydrationBatch = prepared.map(({ immutableSourceBase64: _bytes, ...attachment }) => ({
    ...attachment,
    extractedText: '',
  }))

  const upload = bytesOf(UPLOAD_PART_BYTES, UPLOAD_SEED)
  const scratchRoot = path.join(root, 'scratch', 'ow-scratch-perf', 'namespace')
  await mkdir(path.dirname(path.dirname(scratchRoot)), { recursive: true })
  const model = await modelFixture(root)

  const samples = {
    prepareBatch: await time(runs, prepare),
    hydrateBatch: await time(runs, () => hydrateAttachmentSources(hydrationBatch)),
    imageUpload: await time(runs, async (index) => {
      const uploadId = `perf-${index}`
      beginImageUpload(uploadId, UPLOAD_PART_BYTES * UPLOAD_PARTS)
      for (let part = 0; part < UPLOAD_PARTS - 1; part += 1) {
        await appendImageUploadPart(uploadId, part * UPLOAD_PART_BYTES, upload)
      }
      const done = await completeImageUpload(
        uploadId,
        (UPLOAD_PARTS - 1) * UPLOAD_PART_BYTES,
        upload,
      )
      await rm(done.directory, { recursive: true, force: true })
    }),
    namedImageCopy: await time(runs, async () => {
      const copy = await writeNamedTempAttachment(upload, 'Screenshot.png', 'resource')
      await rm(path.dirname(copy), { recursive: true, force: true })
    }),
    scratchPrepareNew: await time(runs, (index) =>
      prepareSessionScratchDirectory(`session-new-${index}`, scratchRoot),
    ),
    scratchPrepareAgain: await time(runs, () =>
      prepareSessionScratchDirectory('session-again', scratchRoot),
    ),
    scratchSweep: await time(Math.max(1, Math.floor(runs / SWEEP_RUN_DIVISOR)), async (index) => {
      for (let session = 0; session < SCRATCH_DIRECTORIES_PER_SWEEP; session += 1) {
        await prepareSessionScratchDirectory(`sweep-${index}-${session}`, scratchRoot)
      }
      await sweepSessionScratchDirectories(
        ['session-again'],
        scratchRoot,
        Date.now() + SWEEP_LATER_MS,
      )
    }),
    embeddingModelPresent: await time(runs, () =>
      new SessionEmbeddingModelFiles({
        modelId: 'perf/model',
        revision: 'perf',
        files: model.files,
        downloadDirectory: () => model.downloads,
      }).present(),
    ),
  }
  for (const [name, values] of Object.entries(samples)) {
    console.log(
      `${name}: p50 ${rounded(quantile(values, P50))} ms, p95 ${rounded(quantile(values, P95))} ms (${values.length} runs)`,
    )
  }
  if (values.out !== undefined) await writeFile(values.out, JSON.stringify(samples))
}

async function main() {
  // Canonical: a granted attachment root must be its own real path (`/tmp` is a link on macOS).
  const root = await realpath(await mkdtemp(path.join(tmpdir(), 'ow-attach-perf-')))
  try {
    await measure(root)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? (error.stack ?? error.message) : String(error))
  process.exitCode = 1
})
