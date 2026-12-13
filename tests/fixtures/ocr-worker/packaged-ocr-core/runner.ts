// Starts tesseract.js's createWorker with the OCR worker entry (OCR_TEST_WORKER_ENTRY) and engine
// mode (OCR_TEST_OEM), and prints whether the core started. It ends once the core's WASM runs,
// before any language data is read or downloaded.
import { createRequire } from 'node:module'

interface ProgressMessage {
  readonly status: string
  readonly progress: number
}

type CreateWorker = (
  languages: string,
  engineMode: number,
  options: {
    readonly workerPath: string
    readonly langPath: string
    readonly cachePath: string
    readonly logger: (message: ProgressMessage) => void
    readonly errorHandler: (error: unknown) => void
  },
) => Promise<unknown>

function isCreateWorker(value: unknown): value is CreateWorker {
  return typeof value === 'function'
}

/** The test sets every variable: a missing one fails here rather than running something else. */
function requiredEnv(name: string) {
  const value = process.env[name]
  if (value === undefined || value === '') throw new Error(`The runner needs ${name}.`)
  return value
}

function finish(result: { readonly coreLoaded: boolean; readonly error: string | null }) {
  process.stdout.write(JSON.stringify(result))
  process.exit(0)
}

const tesseract: unknown = createRequire(import.meta.url)(requiredEnv('OCR_TEST_TESSERACT_ENTRY'))
const createWorker: unknown =
  typeof tesseract === 'object' && tesseract !== null
    ? Reflect.get(tesseract, 'createWorker')
    : undefined
if (!isCreateWorker(createWorker)) throw new Error('tesseract.js has no createWorker.')

const empty = requiredEnv('OCR_TEST_EMPTY')
createWorker('eng', Number(requiredEnv('OCR_TEST_OEM')), {
  workerPath: requiredEnv('OCR_TEST_WORKER_ENTRY'),
  langPath: empty,
  cachePath: empty,
  logger: (message) => {
    if (message.status === 'initializing tesseract' && message.progress === 1) {
      finish({ coreLoaded: true, error: null })
    }
  },
  errorHandler: (error) => finish({ coreLoaded: false, error: String(error) }),
}).catch((error: unknown) => finish({ coreLoaded: false, error: String(error) }))
