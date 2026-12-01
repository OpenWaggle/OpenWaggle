// An OCR worker entry whose core loader fails, as tesseract.js reports it: a `reject` reply.
require('./reply.cjs')({
  status: 'reject',
  data: "Error: Cannot find module 'tesseract.js-core/tesseract-core-relaxedsimd-lstm'",
})
