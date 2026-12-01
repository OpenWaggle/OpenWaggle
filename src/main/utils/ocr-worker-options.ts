/**
 * How the attachment parser starts tesseract.js. Packaging ships only the tesseract.js-core
 * build these options load (scripts/packaged-runtime-packages.ts), and
 * `scripts/__tests__/packaged-ocr-core.integration.test.ts` runs the real loader against the
 * packaged file set to keep the two in step.
 */

/** tesseract.js's `OEM` values. */
const OEM_LSTM_ONLY = 1
const OEM_DEFAULT = 3

/** `OEM.LSTM_ONLY`: recognize with the LSTM engine and load its LSTM-only language data. */
export const OCR_ENGINE_MODE = OEM_LSTM_ONLY

/**
 * `legacyCore` loads the full core (`tesseract-core-relaxedsimd`, or `tesseract-core` without
 * WASM SIMD), which also runs the LSTM engine. tesseract.js 7.0.0's Node loader loads that one
 * whatever it is asked (#497: it compares a boolean with the OEM numbers), so asking for it keeps
 * the choice the same when tesseract.js fixes its loader. Language data follows `legacyLang`,
 * which stays off.
 */
export const OCR_WORKER_OPTIONS = { legacyCore: true } as const

/**
 * What tesseract.js's `createWorker` hands its Node core loader (`getCore`) for these options:
 * `lstmOnly`, true only for an LSTM engine mode without `legacyCore`. Callers of `getCore`, such as
 * the packaged-app smoke probe, pass this rather than the engine mode, so they load the core the
 * parser loads.
 */
export const OCR_CORE_LOADER_LSTM_ONLY =
  [OEM_LSTM_ONLY, OEM_DEFAULT].includes(OCR_ENGINE_MODE) && !OCR_WORKER_OPTIONS.legacyCore
