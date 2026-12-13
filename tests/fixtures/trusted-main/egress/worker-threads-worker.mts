// Egress through a named import of worker_threads.Worker.
import { Worker } from 'node:worker_threads'
import { NEVER_STARTED } from './values.mts'

export function activate() {
  new Worker(NEVER_STARTED)
}
