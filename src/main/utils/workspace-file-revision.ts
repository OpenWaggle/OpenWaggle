import { createHash } from 'node:crypto'

function contentDigest(content: Uint8Array) {
  return createHash('sha256').update(content).digest('hex')
}

/**
 * A workspace file's revision: its modification time, size and, once read, the digest of its
 * bytes. A save is refused unless the file still has the revision the editor read.
 */
export function workspaceFileRevision(
  modifiedAt: number,
  size: number,
  observedContent?: Uint8Array,
) {
  const digest = observedContent ? contentDigest(observedContent) : 'unobserved'
  return `${String(modifiedAt)}:${String(size)}:${digest}`
}

/** Whether a revision was taken of a file holding exactly `content`. */
export function workspaceFileRevisionHolds(revision: string, content: Uint8Array) {
  return revision.endsWith(`:${String(content.byteLength)}:${contentDigest(content)}`)
}
