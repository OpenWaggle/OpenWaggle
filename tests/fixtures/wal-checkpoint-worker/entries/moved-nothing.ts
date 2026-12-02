// A checkpoint entry whose first checkpoint moved no pages.
import { parentPort } from 'node:worker_threads'

parentPort?.postMessage({ type: 'ready', pages: 0 })
