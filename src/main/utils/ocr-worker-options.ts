/**
 * How the attachment parser starts tesseract.js. Packaging ships only the tesseract.js-core
 * build these options load (scripts/packaged-runtime-packages.ts), and
 * `scripts/__tests__/packaged-ocr-core.integration.test.ts` runs the real loader against the
 * packaged file set to keep the two in step.
 */

/** `OEM.LSTM_ONLY`: recognize with the LSTM engine and load its LSTM-only language data. */
export const OCR_ENGINE_MODE = 1

/**
 * `legacyCore` loads the full core (`tesseract-core-relaxedsimd`, or `tesseract-core` without
 * WASM SIMD), which also runs the LSTM engine. tesseract.js 7.0.0's Node loader loads that one
 * whatever it is asked (#497: it compares a boolean with the OEM numbers), so asking for it keeps
 * the choice the same when tesseract.js fixes its loader. Language data follows `legacyLang`,
 * which stays off.
 */
export const OCR_WORKER_OPTIONS = { legacyCore: true } as const
