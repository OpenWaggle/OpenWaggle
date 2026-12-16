/**
 * A directory read entry by entry that stops at a bound (ADR 0083): `opendir` streams the entries,
 * so a folder of a million names costs no more than the bound. FileSystem reads a directory whole
 * (`readDirectory`, `readDirectoryEntries`), which a walk over a folder someone else fills cannot
 * afford.
 */
import { opendir } from 'node:fs/promises'

export interface BoundedDirectoryEntry {
  readonly name: string
  readonly kind: 'file' | 'directory' | 'symbolic-link' | 'other'
}

/**
 * The first `limit` entries of `directory` in the order the system lists them, and whether more
 * were left unread. Leaving the read, at the bound or on an error, closes the directory. A
 * failure rejects with the system's error (`ENOENT`, `EACCES`, ...).
 */
export async function readDirectoryEntriesUpTo(directory: string, limit: number) {
  const entries: BoundedDirectoryEntry[] = []
  let truncated = false
  for await (const entry of await opendir(directory)) {
    if (entries.length === limit) {
      truncated = true
      break
    }
    entries.push({
      name: entry.name,
      kind: entry.isFile()
        ? 'file'
        : entry.isDirectory()
          ? 'directory'
          : entry.isSymbolicLink()
            ? 'symbolic-link'
            : 'other',
    })
  }
  return { entries, truncated }
}
