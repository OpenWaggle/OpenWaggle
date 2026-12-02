// An OCR worker entry whose core fails to start (a missing or corrupt .wasm). tesseract.js 7.0.0
// starts the core without catching that, so the job gets no answer and the rejection is unhandled.
import { parentPort } from 'node:worker_threads'

parentPort?.on('message', () => {
  void Promise.reject(new Error('The core WASM failed to start.'))
})
