// Answers tesseract.js's job packets the way its worker script does: progress, then the result.
import { parentPort } from 'node:worker_threads'

/** A packet's field, or undefined: every packet gets a reply, as tesseract.js's script sends one. */
function packetField(packet: unknown, name: string): unknown {
  return typeof packet === 'object' && packet !== null ? Reflect.get(packet, name) : undefined
}

export function replyToJobs(answer: { readonly status: string; readonly data: unknown }) {
  parentPort?.on('message', (packet: unknown) => {
    const reply = {
      jobId: packetField(packet, 'jobId'),
      workerId: packetField(packet, 'workerId'),
      action: packetField(packet, 'action'),
    }
    parentPort?.postMessage({ ...reply, status: 'progress', data: { progress: 0 } })
    parentPort?.postMessage({ ...reply, ...answer })
  })
}
