// Answers tesseract.js's job packets the way its worker script does: progress, then the result.
import { parentPort } from 'node:worker_threads'

interface JobPacket {
  readonly jobId: unknown
  readonly workerId: unknown
  readonly action: unknown
}

function isJobPacket(value: unknown): value is JobPacket {
  return typeof value === 'object' && value !== null && 'jobId' in value
}

export function replyToJobs(answer: { readonly status: string; readonly data: unknown }) {
  parentPort?.on('message', (packet: unknown) => {
    if (!isJobPacket(packet)) return
    const reply = { jobId: packet.jobId, workerId: packet.workerId, action: packet.action }
    parentPort?.postMessage({ ...reply, status: 'progress', data: { progress: 0 } })
    parentPort?.postMessage({ ...reply, ...answer })
  })
}
