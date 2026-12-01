// A checkpoint entry whose first checkpoint moved no pages.
require('node:worker_threads').parentPort.postMessage({ type: 'ready', pages: 0 })
