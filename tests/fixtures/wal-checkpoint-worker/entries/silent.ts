// A checkpoint entry that never answers.
const KEEP_ALIVE_MS = 1_000

setInterval(() => undefined, KEEP_ALIVE_MS)
