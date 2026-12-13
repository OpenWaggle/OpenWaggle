// A child process that does nothing until it is killed, for tests that stop or time out a process.
const IDLE_INTERVAL_MS = 1000

setInterval(() => undefined, IDLE_INTERVAL_MS)
