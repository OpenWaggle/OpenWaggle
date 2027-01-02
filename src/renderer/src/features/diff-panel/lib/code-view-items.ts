import type { CodeViewItem, DiffLineAnnotation, FileDiffMetadata } from '@pierre/diffs'
import { parsePatchFiles } from '@pierre/diffs'
import type { GitDiffOmission, GitFileDiff } from '@shared/types/git'

/** Metadata carried on each rendered annotation so the renderer can dispatch back to us. */
export interface ReviewAnnotationMetadata {
  /**
   * 'draft': open new-comment composer;
   * 'pending': saved agent review comment;
   * 'thread': existing remote PR/MR review thread;
   * 'pr-draft': Host-persisted PR/MR draft comment;
   * 'hunk-actions': Stage / Unstage / Revert bar of one section.
   */
  readonly kind: 'draft' | 'pending' | 'thread' | 'pr-draft' | 'hunk-actions'
  readonly filePath: string
  readonly commentId?: string
  readonly threadId?: string
  readonly hunkIndex?: number
  /** What the bar offers, so a change of staged state re-renders it. */
  readonly hunkActionsKey?: string
}

export type ReviewAnnotation = DiffLineAnnotation<ReviewAnnotationMetadata>
export type ReviewCodeViewItem = CodeViewItem<ReviewAnnotationMetadata>

export interface ParsedReviewCodeViewItem {
  readonly filePath: string
  readonly patchHash: string
  readonly fileDiff: FileDiffMetadata
  /** Why the file is listed without its lines; its card is then a header only. */
  readonly omitted?: GitDiffOmission
}

export interface DiffParserWorkerRequest {
  readonly files: readonly GitFileDiff[]
}

export type DiffParserWorkerResponse =
  | { readonly ok: true; readonly items: readonly ParsedReviewCodeViewItem[] }
  | { readonly ok: false; readonly error: string }

const FNV_OFFSET_BASIS_32 = 0x811c9dc5
const FNV_PRIME_32 = 0x01000193
const HASH_RADIX = 36

/**
 * Content-addressed cache key. The renderer caches parsed and highlighted output
 * per key, so the key must change whenever the patch text changes -- keying by
 * file path alone would serve a stale diff after the agent edits the same file.
 */
export function hashPatch(patch: string) {
  let hash = FNV_OFFSET_BASIS_32
  for (let index = 0; index < patch.length; index += 1) {
    hash ^= patch.charCodeAt(index)
    hash = Math.imul(hash, FNV_PRIME_32)
  }
  return (hash >>> 0).toString(HASH_RADIX)
}

export function codeViewItemId(filePath: string) {
  return `diff:${filePath}`
}

/**
 * Parse one file's unified patch into renderer metadata. Returns null when the
 * patch yields no file (empty diff, or a mode-only change git reports with no
 * hunks) so callers can skip the item rather than render an empty section.
 *
 * The card is titled by the row's path. With no ---, +++ or rename line (a mode-only change), Pierre
 * reads the name from "diff --git a/X b/Y", which a folder named with " b/" makes ambiguous. A
 * rename keeps Pierre's old name, so its title stays "old → new".
 */
function parseFileDiff(file: GitFileDiff, patchHash: string) {
  const patches = parsePatchFiles(file.diff, { cacheKeyPrefix: `${file.path}-${patchHash}` })
  for (const patch of patches) {
    const [first] = patch.files
    if (first !== undefined) return first.name === file.path ? first : { ...first, name: file.path }
  }
  return null
}

/**
 * Build the renderer's item list from the diffs we already load. One scroll
 * region containing many files is what CodeView is for, so the whole panel is a
 * single virtualized list rather than a component per file.
 *
 * `version` is content-addressed for the same reason as the cache key: CodeView
 * decides whether to re-render an item from its id plus version, so the version
 * must move when the patch or its annotations move.
 */
export function parseCodeViewItems(files: readonly GitFileDiff[]) {
  const items: ParsedReviewCodeViewItem[] = []
  for (const file of files) {
    // Large diffs can contain megabytes of patch text. Hash that text once per
    // file and reuse the digest for both Pierre's cache key and our version.
    // Re-scanning every patch for the version delayed the first diff paint on
    // the renderer thread without adding any cache-safety information.
    const patchHash = hashPatch(file.diff)
    const fileDiff = parseFileDiff(file, patchHash)
    if (fileDiff === null) continue
    items.push({
      filePath: file.path,
      patchHash,
      fileDiff,
      ...(file.omitted === undefined ? {} : { omitted: file.omitted }),
    })
  }
  return items
}

/** Keep Pierre's append-only prefix identity stable as progressive parsing publishes more files. */
export function createCodeViewItemDecorator() {
  const cache = new WeakMap<
    ParsedReviewCodeViewItem,
    {
      readonly annotations: readonly ReviewAnnotation[] | undefined
      readonly collapsed: boolean
      readonly item: ReviewCodeViewItem
    }
  >()
  return (
    parsedItems: readonly ParsedReviewCodeViewItem[],
    annotationsByPath: ReadonlyMap<string, readonly ReviewAnnotation[]>,
    collapsedPaths?: ReadonlySet<string>,
  ) =>
    parsedItems.map((parsed) => {
      const annotations = annotationsByPath.get(parsed.filePath)
      const collapsed = collapsedPaths?.has(parsed.filePath) === true
      const previous = cache.get(parsed)
      if (previous && previous.annotations === annotations && previous.collapsed === collapsed) {
        return previous.item
      }
      const currentAnnotations = annotations ?? []
      const item = parsed.omitted === undefined ? null : omittedFileItem(parsed)
      if (item !== null) {
        cache.set(parsed, { annotations, collapsed: true, item })
        return item
      }
      const diffItem: ReviewCodeViewItem = {
        id: codeViewItemId(parsed.filePath),
        type: 'diff',
        fileDiff: parsed.fileDiff,
        annotations: [...currentAnnotations],
        ...(collapsed ? { collapsed: true } : {}),
        version: versionFor(parsed.patchHash, currentAnnotations, collapsed),
      }
      cache.set(parsed, { annotations, collapsed, item: diffItem })
      return diffItem
    })
}

/**
 * A file listed without its lines is a collapsed file card: Pierre draws a diff card's counts from
 * its hunks, which a header-only patch lacks (`-0 +0`), and draws none for a file card. The header
 * metadata then shows the tree's note and counts (`DiffCodeView`).
 *
 * The cache key is the patch's, as a diff item's is. Without one Pierre tells two files apart by
 * name and contents, so another Session's or tab's card at the same path, also empty, counted as
 * the same file, and its card threw "rendered a different file than its prepared layout".
 */
function omittedFileItem(parsed: ParsedReviewCodeViewItem) {
  const item: ReviewCodeViewItem = {
    id: codeViewItemId(parsed.filePath),
    type: 'file',
    file: {
      name: parsed.filePath,
      contents: '',
      cacheKey: `file:${parsed.filePath}-${parsed.patchHash}`,
    },
    collapsed: true,
    version: versionFor(parsed.patchHash, [], true),
  }
  return item
}

function versionFor(
  patchHash: string,
  annotations: readonly ReviewAnnotation[],
  collapsed = false,
) {
  const annotationSignature = annotations
    .map(
      (a) =>
        `${a.side}:${String(a.lineNumber)}:${a.metadata.kind}:${a.metadata.commentId ?? a.metadata.threadId ?? `${String(a.metadata.hunkIndex ?? '')}${a.metadata.hunkActionsKey ?? ''}`}`,
    )
    .join('|')
  return Number.parseInt(
    hashPatch(`${patchHash}##${collapsed ? '1' : '0'}##${annotationSignature}`),
    HASH_RADIX,
  )
}
