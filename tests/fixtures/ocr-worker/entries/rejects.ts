// An OCR worker entry whose core loader fails, as tesseract.js reports it: a `reject` reply.
import { replyToJobs } from './reply.ts'

replyToJobs({
  status: 'reject',
  data: "Error: Cannot find module 'tesseract.js-core/tesseract-core-relaxedsimd-lstm'",
})
