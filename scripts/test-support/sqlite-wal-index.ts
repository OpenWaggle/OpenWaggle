import { readFile } from 'node:fs/promises'
import os from 'node:os'

/*
 * SQLite's wal-index (the `-shm` file, https://sqlite.org/walformat.html): a 48-byte header, stored
 * twice, then the checkpoint info. All fields are in the machine's byte order.
 */
const MAX_FRAME_OFFSET = 16
const BACKFILLED_FRAMES_OFFSET = 96

/**
 * How many frames the WAL holds and how many a checkpoint has copied into the database. They are
 * equal once a checkpoint has finished, which is when the next write can start the WAL over.
 */
export async function walCheckpointProgress(databasePath: string) {
  const index = await readFile(`${databasePath}-shm`)
  const read = (offset: number) =>
    os.endianness() === 'LE' ? index.readUInt32LE(offset) : index.readUInt32BE(offset)
  return { frames: read(MAX_FRAME_OFFSET), backfilled: read(BACKFILLED_FRAMES_OFFSET) }
}
