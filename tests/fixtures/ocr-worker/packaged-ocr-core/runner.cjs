// Starts tesseract.js's createWorker with the OCR worker entry (OCR_TEST_WORKER_ENTRY) and engine
// mode (OCR_TEST_OEM), and prints whether the core started. It ends once the core's WASM runs,
// before any language data is read or downloaded.
const { createWorker } = require(process.env.OCR_TEST_TESSERACT_ENTRY)

function finish(result) {
  process.stdout.write(JSON.stringify(result))
  process.exit(0)
}

createWorker('eng', Number(process.env.OCR_TEST_OEM), {
  workerPath: process.env.OCR_TEST_WORKER_ENTRY,
  langPath: process.env.OCR_TEST_EMPTY,
  cachePath: process.env.OCR_TEST_EMPTY,
  logger: (message) => {
    if (message.status === 'initializing tesseract' && message.progress === 1) {
      finish({ coreLoaded: true, error: null })
    }
  },
  errorHandler: (error) => finish({ coreLoaded: false, error: String(error) }),
}).catch((error) => finish({ coreLoaded: false, error: String(error) }))
