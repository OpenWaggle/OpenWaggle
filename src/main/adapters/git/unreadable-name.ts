/** A name that is not valid UTF-8 is read, from Git or a folder listing, with this in its place. */
export const UNREADABLE_NAME = '\uFFFD'

/**
 * Throws for a name that is not valid UTF-8 (Linux allows any bytes): the path it reads as is not
 * the one on disk, so looking at it would find nothing there and vouch for what it holds.
 */
export function readableName(name: string, what: string) {
  if (name.includes(UNREADABLE_NAME)) {
    throw new Error(`${what} ${name} has a name that is not UTF-8.`)
  }
  return name
}
