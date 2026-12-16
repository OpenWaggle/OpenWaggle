/**
 * Starts a worker-thread entry of this folder by path, with its job as `workerData` (ADR 0083).
 * The launchers elsewhere in the main process build the job and handle the replies; only the
 * thread itself is made here, since no Effect service starts a Node `Worker` from a file.
 */
import { Worker } from 'node:worker_threads'

export interface WorkerThreadOptions {
  readonly workerData: unknown
  readonly resourceLimits?: {
    readonly maxOldGenerationSizeMb: number
    readonly maxYoungGenerationSizeMb: number
    readonly stackSizeMb: number
  }
}

export function startWorkerThread(entryPath: string, options: WorkerThreadOptions) {
  return new Worker(entryPath, {
    workerData: options.workerData,
    ...(options.resourceLimits === undefined ? {} : { resourceLimits: options.resourceLimits }),
  })
}
