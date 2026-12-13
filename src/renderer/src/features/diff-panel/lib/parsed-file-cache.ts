import type { GitFileDiff } from '@shared/types/git'
import { type ParsedReviewCodeViewItem, parseCodeViewItems } from './code-view-items'

/**
 * Each file's parsed items for the patch they were parsed from. A refresh usually changes a few
 * files, so the rest keep their parsed objects: nothing to re-parse, and the decorator hands Pierre
 * the same items, so it re-renders only the files that changed.
 */
export type ParsedFileCache = Map<
  string,
  { readonly diff: string; readonly items: readonly ParsedReviewCodeViewItem[] }
>

export function cachedItems(cache: ParsedFileCache, file: GitFileDiff) {
  const cached = cache.get(file.path)
  return cached?.diff === file.diff ? cached.items : null
}

export function parseFileCached(cache: ParsedFileCache, file: GitFileDiff) {
  const cached = cachedItems(cache, file)
  if (cached !== null) return cached
  const items = parseCodeViewItems([file])
  cache.set(file.path, { diff: file.diff, items })
  return items
}

/** Forget files no longer in the diff, so the cache holds one diff's worth of patches. */
export function pruneParsedFiles(cache: ParsedFileCache, files: readonly GitFileDiff[]) {
  const paths = new Set(files.map((file) => file.path))
  for (const path of cache.keys()) if (!paths.has(path)) cache.delete(path)
}

export function uncachedFiles(cache: ParsedFileCache, files: readonly GitFileDiff[]) {
  return files.filter((file) => cachedItems(cache, file) === null)
}
