// An OCR worker entry that never answers a job.
const { parentPort } = require('node:worker_threads')

parentPort.on('message', () => {})
