// Prints its first argument as a line, if it has one, then runs until it is stopped.
const KEEP_ALIVE_MS = 1000

const line = process.argv[2]
if (line !== undefined) console.log(line)
setInterval(() => undefined, KEEP_ALIVE_MS)
