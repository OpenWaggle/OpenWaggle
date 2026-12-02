// Egress through a namespace import of worker_threads.
import * as wt from 'node:worker_threads'
import { NEVER_STARTED } from './values.mts'

export async function activate() {
  new wt.Worker(NEVER_STARTED)
}
