import type { GitFileDiff } from '@shared/types/git'
import { useEffect, useMemo, useState } from 'react'
import {
  createCodeViewItemDecorator,
  type DiffParserWorkerRequest,
  type DiffParserWorkerResponse,
  type ParsedReviewCodeViewItem,
  parseCodeViewItems,
  type ReviewAnnotation,
} from '@/features/diff-panel/lib/code-view-items'
import {
  cachedItems,
  type ParsedFileCache,
  parseFileCached,
  pruneParsedFiles,
  uncachedFiles,
} from '@/features/diff-panel/lib/parsed-file-cache'

const SYNCHRONOUS_FILE_LIMIT = 4
const FILES_PER_BUILD_SLICE = 4
const FILES_IN_FIRST_BUILD_SLICE = 1
// JavaScript parsers consume UTF-16 strings. Bounding code units avoids allocating another encoded
// copy merely to count bytes while still constraining the actual input the parser scans.
const MAIN_THREAD_PATCH_UNIT_BUDGET = 64 * 1024

interface BuiltItems {
  readonly contentKey: string
  readonly files: readonly GitFileDiff[]
  readonly items: readonly ParsedReviewCodeViewItem[] | null
  readonly complete: boolean
  readonly error: string | null
}

/** The last fully prepared items, kept on screen while a changed file list is prepared. */
interface SettledItems {
  readonly contentKey: string
  /** The file list the items were prepared from. */
  readonly files: readonly GitFileDiff[]
  readonly items: readonly ParsedReviewCodeViewItem[]
}

function yieldToRenderer() {
  return new Promise<void>((resolve) => window.setTimeout(resolve, 0))
}

function patchUnits(files: readonly GitFileDiff[]) {
  return files.reduce((total, file) => total + file.diff.length, 0)
}

function nextSliceEnd(files: readonly GitFileDiff[], start: number) {
  let end = start
  let units = 0
  const fileLimit = start === 0 ? FILES_IN_FIRST_BUILD_SLICE : FILES_PER_BUILD_SLICE
  while (end < files.length && end - start < fileLimit) {
    const nextUnits = files[end]?.diff.length ?? 0
    if (nextUnits > MAIN_THREAD_PATCH_UNIT_BUDGET) break
    if (end > start && units + nextUnits > MAIN_THREAD_PATCH_UNIT_BUDGET) break
    units += nextUnits
    end += 1
    if (units >= MAIN_THREAD_PATCH_UNIT_BUDGET) break
  }
  return end
}

function createDiffParserWorker() {
  return new Worker(new URL('../workers/diff-parser.worker.ts', import.meta.url), {
    type: 'module',
  })
}

function parseOversizedFileInWorker(file: GitFileDiff, worker: Worker) {
  return new Promise<readonly ParsedReviewCodeViewItem[]>((resolve, reject) => {
    worker.onmessage = (event: MessageEvent<DiffParserWorkerResponse>) => {
      const response = event.data
      if (response.ok) resolve(response.items)
      else reject(new Error(response.error))
    }
    worker.onerror = (event) => reject(new Error(event.message || 'Could not prepare this diff.'))
    worker.postMessage({ files: [file] } satisfies DiffParserWorkerRequest)
  })
}

/** One step of a build: the items it prepared and the index of the next unprepared file. */
interface PreparedStep {
  readonly items: readonly ParsedReviewCodeViewItem[]
  readonly next: number
  /** The step reused a file prepared before, so it has nothing new to show yet. */
  readonly reused: boolean
}

/** How a build reads and records each file's items. */
interface BuildFiles {
  readonly parse: (file: GitFileDiff) => readonly ParsedReviewCodeViewItem[]
  readonly record: (
    file: GitFileDiff,
    items: readonly ParsedReviewCodeViewItem[],
  ) => readonly ParsedReviewCodeViewItem[]
  readonly isCached: (file: GitFileDiff) => boolean
}

/** The worker parsing an oversized file, so cancelling a build can stop it. */
interface WorkerSlot {
  current: Worker | null
}

async function parseOversizedFile(file: GitFileDiff, slot: WorkerSlot) {
  const worker = createDiffParserWorker()
  slot.current = worker
  try {
    return await parseOversizedFileInWorker(file, worker)
  } finally {
    worker.terminate()
    slot.current = null
  }
}

/** Prepare from `index`: a cached file, one oversized file in a worker, or one bounded slice. */
async function prepareStep(
  files: readonly GitFileDiff[],
  index: number,
  build: BuildFiles,
  slot: WorkerSlot,
) {
  const file = files[index]
  if (file === undefined) {
    return { items: [], next: files.length, reused: false } satisfies PreparedStep
  }
  if (build.isCached(file)) {
    return { items: build.parse(file), next: index + 1, reused: true } satisfies PreparedStep
  }
  if (file.diff.length > MAIN_THREAD_PATCH_UNIT_BUDGET) {
    const items = build.record(file, await parseOversizedFile(file, slot))
    return { items, next: index + 1, reused: false } satisfies PreparedStep
  }
  const end = nextSliceEnd(files, index)
  if (end === index) throw new Error('Could not prepare this diff.')
  return {
    items: files.slice(index, end).flatMap((sliced) => build.parse(sliced)),
    next: end,
    reused: false,
  } satisfies PreparedStep
}

/**
 * Prepare `files` in slices, reusing the items `cache` already holds. Newly parsed files enter the
 * cache only once the whole list is ready, so a render during the build never finds the list
 * half-cached and switches to the synchronous path midway.
 */
function buildProgressively(
  files: readonly GitFileDiff[],
  contentKey: string,
  cache: ParsedFileCache,
  onBuilt: (built: BuiltItems) => void,
) {
  const parsed: ParsedFileCache = new Map()
  const record = (file: GitFileDiff, items: readonly ParsedReviewCodeViewItem[]) => {
    parsed.set(file.path, { diff: file.diff, items })
    return items
  }
  const buildFiles: BuildFiles = {
    record,
    parse: (file) => record(file, cachedItems(cache, file) ?? parseCodeViewItems([file])),
    isCached: (file) => cachedItems(cache, file) !== null,
  }
  const publish = (built: BuiltItems) => {
    if (built.complete) {
      for (const [path, entry] of parsed) cache.set(path, entry)
      pruneParsedFiles(cache, files)
    }
    onBuilt(built)
  }
  let cancelled = false
  const slot: WorkerSlot = { current: null }
  const build = async () => {
    await yieldToRenderer()
    if (cancelled) return
    const items: ParsedReviewCodeViewItem[] = []
    try {
      for (let index = 0; index < files.length;) {
        const step = await prepareStep(files, index, buildFiles, slot)
        if (cancelled) return
        items.push(...step.items)
        index = step.next
        const complete = index === files.length
        // A reused file is not news: publish it with the next parsed slice, or at the end.
        if (step.reused && !complete) continue
        publish({ contentKey, files, items: [...items], complete, error: null })
        if (!complete) await yieldToRenderer()
      }
    } catch (error) {
      if (!cancelled) {
        publish({
          contentKey,
          files,
          items: null,
          complete: false,
          error: error instanceof Error ? error.message : String(error),
        })
      }
    }
  }

  void build()
  return () => {
    cancelled = true
    slot.current?.terminate()
  }
}

/** What has been prepared for exactly these files and this diff. */
function currentPreparation(input: {
  readonly built: BuiltItems | null
  readonly files: readonly GitFileDiff[]
  readonly contentKey: string
  readonly immediateItems: readonly ParsedReviewCodeViewItem[] | null
}) {
  const { built, files, contentKey, immediateItems } = input
  const currentBuild = built?.files === files && built.contentKey === contentKey ? built : null
  return {
    currentBuild,
    complete: immediateItems !== null || currentBuild?.complete === true,
    freshItems: immediateItems ?? currentBuild?.items ?? null,
  }
}

/** Every item, parsed now, when only a few small files changed since the last preparation. */
function immediateParse(cache: ParsedFileCache, files: readonly GitFileDiff[]) {
  const changed = uncachedFiles(cache, files)
  if (
    changed.length > SYNCHRONOUS_FILE_LIMIT ||
    patchUnits(changed) > MAIN_THREAD_PATCH_UNIT_BUDGET
  ) {
    return null
  }
  const items = files.flatMap((file) => parseFileCached(cache, file))
  pruneParsedFiles(cache, files)
  return items
}

/**
 * The last complete preparation of `contentKey`, remembered during render so no frame shows an
 * empty diff while a changed file list is prepared. Another diff gets null.
 *
 * Items belong to the key their files arrived with. The key changes first when the scope does,
 * and the old scope's files stay until the new ones load, so those files are never remembered as
 * the new scope's diff. An empty preparation means the diff went empty: what was remembered no
 * longer exists, so it is forgotten rather than shown again while a later large diff is prepared.
 */
function useSettledItems(
  contentKey: string,
  files: readonly GitFileDiff[],
  completeItems: readonly ParsedReviewCodeViewItem[] | null,
) {
  const [settled, setSettled] = useState<SettledItems | null>(null)
  const filesOfAnotherKey = settled?.files === files && settled.contentKey !== contentKey
  if (completeItems?.length === 0 && settled !== null) setSettled(null)
  if (
    completeItems !== null &&
    completeItems.length > 0 &&
    !filesOfAnotherKey &&
    (settled?.items !== completeItems || settled.contentKey !== contentKey)
  ) {
    setSettled({ contentKey, files, items: completeItems })
  }
  return settled?.contentKey === contentKey ? settled.items : null
}

/**
 * Parse large patches without monopolising the renderer.
 *
 * Small diffs retain a zero-delay path. Multi-file patches are sliced by both file count and parser
 * input size, publishing the first batch immediately. A single oversized file cannot be subdivided
 * safely as a unified patch, so it is parsed in a short-lived worker before Pierre mounts its own
 * highlighting worker.
 *
 * Files whose patch has not changed keep their parsed items, and the size budgets count only the
 * files that changed, so a refresh after a turn usually prepares synchronously. When it cannot,
 * the last prepared items for the same `contentKey` (one diff scope) stay on screen until the new
 * ones are ready: showing nothing in between unmounted the diff and lost the reader's scroll.
 */
export function useProgressiveCodeViewItems(
  files: readonly GitFileDiff[],
  annotationsByPath: ReadonlyMap<string, readonly ReviewAnnotation[]>,
  contentKey = '',
) {
  // Pierre compares controlled item prefixes by reference. This per-view WeakMap cache is an
  // identity contract with that external API; old parsed snapshots are not retained by the cache.
  const decorateItems = useMemo(() => createCodeViewItemDecorator(), [])
  const parsedFiles = useMemo<ParsedFileCache>(() => new Map(), [])
  const immediateItems = useMemo(() => immediateParse(parsedFiles, files), [files, parsedFiles])
  const [built, setBuilt] = useState<BuiltItems | null>(null)

  useEffect(() => {
    if (immediateItems !== null) return
    return buildProgressively(files, contentKey, parsedFiles, setBuilt)
  }, [contentKey, files, immediateItems, parsedFiles])

  const { currentBuild, complete, freshItems } = currentPreparation({
    built,
    files,
    contentKey,
    immediateItems,
  })
  const stale = useSettledItems(contentKey, files, complete ? freshItems : null)
  const parsedItems = complete ? freshItems : (stale ?? freshItems)
  const items = useMemo(
    () => (parsedItems === null ? null : decorateItems(parsedItems, annotationsByPath)),
    [parsedItems, annotationsByPath, decorateItems],
  )
  const preparedPaths = useMemo(
    () => new Set(parsedItems?.map((item) => item.filePath) ?? []),
    [parsedItems],
  )
  return {
    items,
    preparedPaths,
    preparationComplete: complete || (stale !== null && parsedItems === stale),
    error: currentBuild?.error ?? null,
  }
}
