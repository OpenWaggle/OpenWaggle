// A checkpoint entry that reports a failure instead of a checkpoint.
import { parentPort } from 'node:worker_threads'

parentPort?.postMessage({ type: 'failed', error: 'locked' })
