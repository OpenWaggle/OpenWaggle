// A checkpoint entry that reports a failure instead of a checkpoint.
require('node:worker_threads').parentPort.postMessage({ type: 'failed', error: 'locked' })
