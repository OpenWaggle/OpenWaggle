// Egress through a Worker constructed through Reflect.
import { Worker } from 'node:worker_threads'
import { NEVER_STARTED } from './values.mts'

export async function activate() {
  Reflect.construct(Worker, [NEVER_STARTED])
}
