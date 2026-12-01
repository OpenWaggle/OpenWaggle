// Answers tesseract.js's job packets the way its worker script does: progress, then the result.
const { parentPort } = require('node:worker_threads')

module.exports = function replyToJobs(answer) {
  parentPort.on('message', (packet) => {
    const reply = { jobId: packet.jobId, workerId: packet.workerId, action: packet.action }
    parentPort.postMessage({ ...reply, status: 'progress', data: { progress: 0 } })
    parentPort.postMessage({ ...reply, ...answer })
  })
}
