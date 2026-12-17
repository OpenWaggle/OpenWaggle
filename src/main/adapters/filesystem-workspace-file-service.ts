import type { WorkspaceContentMatch } from '@shared/types/workspace-files'
import { Layer } from 'effect'
import * as Effect from 'effect/Effect'
import * as FileSystem from 'effect/FileSystem'
import * as Path from 'effect/Path'
import { showItemInFolder } from '../host-shell/desktop-ui'
import { runPlatformEffect } from '../platform/platform-services'
import { WorkspaceFileService } from '../ports/workspace-file-service'
import { applyWorkspaceDocumentEdits, writeWorkspaceFile } from './workspace-document-writer'
import {
  createWorkspaceEntry,
  duplicateWorkspaceEntry,
  moveWorkspaceEntry,
  trashWorkspaceEntry,
} from './workspace-entry-mutations'
import { listAvailableWorkspaceExternalEditors } from './workspace-external-editor'
import { openWorkspaceFileInExternalEditor } from './workspace-external-editor-launcher'
import { hasBinaryBytes } from './workspace-file-content'
import {
  contentSearchEpoch,
  invalidateWorkspaceFileIndex,
  projectIndex,
} from './workspace-file-index'
import { readWorkspaceFilePage } from './workspace-file-pages'
import {
  existingWorkspaceFileBelow,
  resolveExistingWorkspaceEntry,
  resolveExistingWorkspaceFile,
  workspaceFileError,
} from './workspace-file-paths'
import { readWorkspaceFile } from './workspace-file-reader'
import { unwatchWorkspaceFiles, watchWorkspaceFiles } from './workspace-file-watcher'
import { searchIndexedFiles } from './workspace-file-search'

const MAX_CONTENT_SEARCH_BYTES = 1024 * 1024
const CONTENT_SEARCH_CONCURRENCY = 12
const utf8Decoder = new TextDecoder()

/** Bumped by a newer search or a cancel of one owner in one project: only its search ends. */
const contentSearchGenerationByOwner = new Map<string, number>()

interface ContentSearchScope {
  readonly projectPath: string
  readonly searchOwner?: string
}

function contentSearchOwnerKey(scope: ContentSearchScope) {
  return `${scope.searchOwner ?? ''}\u0000${scope.projectPath}`
}

function nextContentSearchGeneration(ownerKey: string) {
  const next = (contentSearchGenerationByOwner.get(ownerKey) ?? 0) + 1
  contentSearchGenerationByOwner.set(ownerKey, next)
  return next
}

async function searchWorkspaceContent(
  input: ContentSearchScope & {
    readonly query: string
    readonly limit: number
  },
) {
  const query = input.query.trim()
  if (!query) return []
  const ownerKey = contentSearchOwnerKey(input)
  const generation = nextContentSearchGeneration(ownerKey)
  const epoch = contentSearchEpoch(input.projectPath)
  const current = () =>
    contentSearchGenerationByOwner.get(ownerKey) === generation &&
    contentSearchEpoch(input.projectPath) === epoch
  const { projectRoot, index } = await projectIndex(input.projectPath)
  const lowerQuery = query.toLowerCase()
  const matches: WorkspaceContentMatch[] = []
  let cursor = 0

  function collectMatches(entry: (typeof index.entries)[number], data: Uint8Array) {
    const lines = utf8Decoder.decode(data).split(/\r?\n/u)
    for (let lineIndex = 0; lineIndex < lines.length; lineIndex += 1) {
      if (matches.length >= input.limit) break
      const lineText = lines[lineIndex] ?? ''
      const matchStart = lineText.toLowerCase().indexOf(lowerQuery)
      if (matchStart < 0) continue
      matches.push({
        path: entry.path,
        basename: entry.basename,
        lineNumber: lineIndex + 1,
        lineText: lineText.trim(),
        matchStart,
        matchLength: query.length,
      })
    }
  }

  const worker = Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem
    while (current() && cursor < index.entries.length && matches.length < input.limit) {
      const entry = index.entries[cursor]
      cursor += 1
      if (!entry) continue
      const data = yield* existingWorkspaceFileBelow(projectRoot, entry.path).pipe(
        Effect.flatMap((resolved) =>
          resolved.stats.size > MAX_CONTENT_SEARCH_BYTES
            ? Effect.succeed(null)
            : fs.readFile(resolved.realFilePath),
        ),
        // Files may disappear while the index is being searched.
        Effect.orElseSucceed(() => null),
      )
      if (data && !hasBinaryBytes(data)) collectMatches(entry, data)
    }
  })

  // One run for the whole search: its workers share the platform services.
  await runPlatformEffect(
    Effect.all(
      Array.from({ length: CONTENT_SEARCH_CONCURRENCY }, () => worker),
      { concurrency: 'unbounded', discard: true },
    ),
  )
  return matches.slice(0, input.limit)
}

function absoluteFilePath(candidate: string) {
  return Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem
    const path = yield* Path.Path
    if (!path.isAbsolute(candidate)) {
      return yield* Effect.fail(new Error('File path must be absolute.'))
    }
    const filePath = yield* fs.realPath(candidate)
    const stats = yield* fs.stat(filePath)
    if (stats.type !== 'File') return yield* Effect.fail(new Error('Path must resolve to a file.'))
    return filePath
  })
}

function cancelWorkspaceContentSearch(scope: ContentSearchScope) {
  nextContentSearchGeneration(contentSearchOwnerKey(scope))
}

async function mutateWorkspaceEntry(
  operation: typeof createWorkspaceEntry,
  input: Parameters<typeof createWorkspaceEntry>[0],
) {
  const result = await operation(input)
  invalidateWorkspaceFileIndex(result.projectRoot)
  return {
    path: result.path,
    ...(result.previousPath ? { previousPath: result.previousPath } : {}),
  }
}

async function mutateExistingWorkspaceEntry(
  operation:
    | typeof moveWorkspaceEntry
    | typeof duplicateWorkspaceEntry
    | typeof trashWorkspaceEntry,
  input: Parameters<typeof moveWorkspaceEntry>[0],
) {
  const result = await operation(input)
  invalidateWorkspaceFileIndex(result.projectRoot)
  return {
    path: result.path,
    ...(result.previousPath ? { previousPath: result.previousPath } : {}),
  }
}

export const FilesystemWorkspaceFileLive = Layer.succeed(
  WorkspaceFileService,
  WorkspaceFileService.of({
    searchFiles: (input) =>
      Effect.tryPromise({
        try: async () => {
          const { projectRoot, index } = await projectIndex(input.projectPath)
          return searchIndexedFiles(projectRoot, index.entries, input.query, input.limit)
        },
        catch: (cause) => workspaceFileError('search-files', cause),
      }),
    searchContent: (input) =>
      Effect.tryPromise({
        try: () => searchWorkspaceContent(input),
        catch: (cause) => workspaceFileError('search-content', cause),
      }),
    cancelContentSearch: (input) => Effect.sync(() => cancelWorkspaceContentSearch(input)),
    readFile: (input) =>
      Effect.tryPromise({
        try: () => readWorkspaceFile(input),
        catch: (cause) => workspaceFileError('read-file', cause),
      }),
    readFileWithEncoding: (input) =>
      Effect.tryPromise({
        try: () => readWorkspaceFile(input, input.encoding),
        catch: (cause) => workspaceFileError('read-file-with-encoding', cause),
      }),
    writeFile: (input) =>
      Effect.tryPromise({
        try: () => writeWorkspaceFile(input),
        catch: (cause) => workspaceFileError('write-file', cause),
      }),
    applyDocumentEdits: (input) =>
      Effect.tryPromise({
        try: () => applyWorkspaceDocumentEdits(input),
        catch: (cause) => workspaceFileError('apply-document-edits', cause),
      }),
    listExternalEditors: () =>
      Effect.tryPromise({
        try: () => listAvailableWorkspaceExternalEditors(),
        catch: (cause) => workspaceFileError('list-external-editors', cause),
      }),
    openFile: (input) =>
      Effect.tryPromise({
        try: async () => {
          const filePath = (await resolveExistingWorkspaceFile(input)).realFilePath
          await openWorkspaceFileInExternalEditor({
            editor: input.editor,
            filePath,
            ...(input.line === undefined ? {} : { line: input.line }),
            ...(input.column === undefined ? {} : { column: input.column }),
          })
        },
        catch: (cause) => workspaceFileError('open-file', cause),
      }),
    openAbsoluteFile: (input) =>
      Effect.tryPromise({
        try: async () => {
          const filePath = await runPlatformEffect(absoluteFilePath(input.path))
          await openWorkspaceFileInExternalEditor({
            editor: input.editor,
            filePath,
            ...(input.line === undefined ? {} : { line: input.line }),
            ...(input.column === undefined ? {} : { column: input.column }),
          })
        },
        catch: (cause) => workspaceFileError('open-absolute-file', cause),
      }),
    createEntry: (input) =>
      Effect.tryPromise({
        try: () => mutateWorkspaceEntry(createWorkspaceEntry, input),
        catch: (cause) => workspaceFileError('create-entry', cause),
      }),
    moveEntry: (input) =>
      Effect.tryPromise({
        try: () => mutateExistingWorkspaceEntry(moveWorkspaceEntry, input),
        catch: (cause) => workspaceFileError('move-entry', cause),
      }),
    duplicateEntry: (input) =>
      Effect.tryPromise({
        try: () => mutateExistingWorkspaceEntry(duplicateWorkspaceEntry, input),
        catch: (cause) => workspaceFileError('duplicate-entry', cause),
      }),
    trashEntry: (input) =>
      Effect.tryPromise({
        try: () => mutateExistingWorkspaceEntry(trashWorkspaceEntry, input),
        catch: (cause) => workspaceFileError('trash-entry', cause),
      }),
    revealEntry: (input) =>
      Effect.tryPromise({
        try: async () => showItemInFolder((await resolveExistingWorkspaceEntry(input)).realPath),
        catch: (cause) => workspaceFileError('reveal-entry', cause),
      }),
    readPage: (input) =>
      Effect.tryPromise({
        try: () => readWorkspaceFilePage(input),
        catch: (cause) => workspaceFileError('read-page', cause),
      }),
    watch: (input) =>
      Effect.tryPromise({
        try: () => watchWorkspaceFiles(input.projectRoot, input.subscriber),
        catch: (cause) => workspaceFileError('watch', cause),
      }),
    unwatch: (input) =>
      Effect.tryPromise({
        try: () => unwatchWorkspaceFiles(input.projectRoot, input.subscriberId),
        catch: (cause) => workspaceFileError('unwatch', cause),
      }),
  }),
)
