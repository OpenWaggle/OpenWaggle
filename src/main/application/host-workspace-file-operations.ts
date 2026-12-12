import { COMPOSER, WORKSPACE_FILES } from '@shared/constants/resource-limits'
import { WORKSPACE_EDITOR_PERFORMANCE } from '@shared/constants/workspace-editor-performance'
import { safeDecodeUnknown, Schema, SchemaCheck } from '@shared/schema'
import {
  workspaceDocumentApplyInputSchema,
  workspaceEntryCreateInputSchema,
  workspaceEntryMutationInputSchema,
  workspaceFileWriteInputSchema,
  workspaceNonEmptyStringSchema,
} from '@shared/schemas/workspace-files-requests'
import type { IpcInvokeChannel } from '@shared/types/ipc'
import type {
  WorkspaceDocumentApplyResult,
  WorkspaceFileWriteResult,
} from '@shared/types/workspace-files'
import { WORKSPACE_TEXT_ENCODINGS } from '@shared/types/workspace-files'
import * as Effect from 'effect/Effect'
import type { WorkspaceFileError } from '../errors'
import { WorkspaceFileService } from '../ports/workspace-file-service'
import { invalidateGitStatusCache } from '../services/git-status-cache'
import { assertBoundedDocumentEditWorkload } from '../utils/workspace-document-edit-workload'
import { toWorkspaceFileReadWire } from '../utils/workspace-file-read-wire'
import { answerFolderMissing, whenFolderMissing } from './folder-missing-answer'
import { authorizeHostUiWorkspaceProject } from './workspace-project-authorization'

/**
 * The workspace file and composer suggestion operations the Session Host runs for the desktop
 * app from revision 35 (ADR 0079, package D). Each decodes its arguments as the window's handler
 * did and reaches only folders the Host authorizes itself.
 */

const MAX_WORKSPACE_QUERY_CODE_UNITS = 1_024
const MAX_SEARCH_OWNER_CODE_UNITS = 256
const workspaceQuerySchema = Schema.String.pipe(
  Schema.check(SchemaCheck.maxLength(MAX_WORKSPACE_QUERY_CODE_UNITS)),
)
const explorerResultLimitSchema = Schema.Number.pipe(
  Schema.check(SchemaCheck.int()),
  Schema.check(SchemaCheck.between(1, WORKSPACE_FILES.EXPLORER_RESULT_LIMIT + 1)),
)
const contentResultLimitSchema = Schema.Number.pipe(
  Schema.check(SchemaCheck.int()),
  Schema.check(SchemaCheck.between(1, WORKSPACE_FILES.CONTENT_RESULT_LIMIT)),
)
const nonNegativeIntegerSchema = Schema.Number.pipe(
  Schema.check(SchemaCheck.int()),
  Schema.check(SchemaCheck.greaterThanOrEqualTo(0)),
)
const pageLimitSchema = Schema.Number.pipe(
  Schema.check(SchemaCheck.int()),
  Schema.check(SchemaCheck.between(1, WORKSPACE_EDITOR_PERFORMANCE.SOURCE_PAGE_MAX_BYTES)),
)
const encodingSchema = Schema.Literals(WORKSPACE_TEXT_ENCODINGS)
/** Who started a content search, so only its own newer search or cancel ends it. */
const searchOwnerSchema = workspaceNonEmptyStringSchema.pipe(
  Schema.check(SchemaCheck.maxLength(MAX_SEARCH_OWNER_CODE_UNITS)),
)

/** Decodes one argument, failing with the message the window's handler gave. */
function decodeArgument<A, I>(
  channel: IpcInvokeChannel,
  schema: Schema.Codec<A, I>,
  value: unknown,
) {
  const decoded = safeDecodeUnknown(schema, value)
  const effect: Effect.Effect<A, Error> = decoded.success
    ? Effect.succeed(decoded.data)
    : Effect.fail(new Error(`Invalid arguments for "${channel}": ${decoded.issues.join('; ')}`))
  return effect
}

function authorizedProject(channel: IpcInvokeChannel, rawProjectPath: unknown) {
  return decodeArgument(channel, workspaceNonEmptyStringSchema, rawProjectPath).pipe(
    Effect.flatMap(authorizeHostUiWorkspaceProject),
  )
}

/**
 * A save or a tree change and the Git status invalidation after it, as one step that finishes:
 * the file system work runs to its end once started, even when the desktop app's connection
 * closes, so the cache is invalidated after it and never before.
 */
function finishing<A extends object>(
  projectPath: string,
  change: Effect.Effect<A, WorkspaceFileError>,
  changedTree: (result: A) => boolean,
) {
  return Effect.uninterruptible(
    change.pipe(
      Effect.tap((result) =>
        Effect.sync(() => {
          if (changedTree(result)) invalidateGitStatusCache(projectPath)
        }),
      ),
    ),
  )
}

const saved = (result: WorkspaceFileWriteResult | WorkspaceDocumentApplyResult) =>
  result.status === 'saved'
const always = () => true

/** The Files panel's listing; a Session folder that is gone answers with the Host's sentence. */
export function searchWorkspaceFilesOperation(
  rawProjectPath: unknown,
  rawQuery: unknown,
  rawLimit: unknown,
) {
  return answerFolderMissing(
    rawProjectPath,
    Effect.gen(function* () {
      const channel = 'workspace-files:search'
      const projectPath = yield* authorizedProject(channel, rawProjectPath)
      const query = yield* decodeArgument(channel, workspaceQuerySchema, rawQuery)
      const limit = yield* decodeArgument(channel, explorerResultLimitSchema, rawLimit)
      const results = yield* (yield* WorkspaceFileService).searchFiles({
        projectPath,
        query,
        limit,
      })
      return [...results]
    }),
  )
}

export function searchWorkspaceContentOperation(
  rawProjectPath: unknown,
  rawQuery: unknown,
  rawLimit: unknown,
  rawSearchOwner: unknown,
) {
  return Effect.gen(function* () {
    const channel = 'workspace-files:search-content'
    const projectPath = yield* authorizedProject(channel, rawProjectPath)
    const query = yield* decodeArgument(channel, workspaceQuerySchema, rawQuery)
    const limit = yield* decodeArgument(channel, contentResultLimitSchema, rawLimit)
    const searchOwner = yield* decodeArgument(channel, searchOwnerSchema, rawSearchOwner)
    const results = yield* (yield* WorkspaceFileService).searchContent({
      projectPath,
      query,
      limit,
      searchOwner,
    })
    return [...results]
  })
}

export function cancelWorkspaceContentSearchOperation(
  rawProjectPath: unknown,
  rawSearchOwner: unknown,
) {
  return Effect.gen(function* () {
    const channel = 'workspace-files:cancel-content-search'
    const projectPath = yield* authorizedProject(channel, rawProjectPath)
    const searchOwner = yield* decodeArgument(channel, searchOwnerSchema, rawSearchOwner)
    yield* (yield* WorkspaceFileService).cancelContentSearch({ projectPath, searchOwner })
  })
}

/** An open file; a Session opened with the file pane in its address reads it at once. */
export function readWorkspaceFileOperation(rawProjectPath: unknown, rawPath: unknown) {
  return answerFolderMissing(
    rawProjectPath,
    Effect.gen(function* () {
      const channel = 'workspace-files:read'
      const projectPath = yield* authorizedProject(channel, rawProjectPath)
      const path = yield* decodeArgument(channel, workspaceNonEmptyStringSchema, rawPath)
      const result = yield* (yield* WorkspaceFileService).readFile({ projectPath, path })
      return toWorkspaceFileReadWire(result)
    }),
  )
}

export function readWorkspaceFileWithEncodingOperation(
  rawProjectPath: unknown,
  rawPath: unknown,
  rawEncoding: unknown,
) {
  return Effect.gen(function* () {
    const channel = 'workspace-files:read-with-encoding'
    const projectPath = yield* authorizedProject(channel, rawProjectPath)
    const path = yield* decodeArgument(channel, workspaceNonEmptyStringSchema, rawPath)
    const encoding = yield* decodeArgument(channel, encodingSchema, rawEncoding)
    const result = yield* (yield* WorkspaceFileService).readFileWithEncoding({
      projectPath,
      path,
      encoding,
    })
    return toWorkspaceFileReadWire(result)
  })
}

export function readWorkspaceFilePageOperation(
  rawProjectPath: unknown,
  rawPath: unknown,
  rawOffset: unknown,
  rawLimit: unknown,
) {
  return Effect.gen(function* () {
    const channel = 'workspace-files:read-page'
    const projectPath = yield* authorizedProject(channel, rawProjectPath)
    const path = yield* decodeArgument(channel, workspaceNonEmptyStringSchema, rawPath)
    const offset = yield* decodeArgument(channel, nonNegativeIntegerSchema, rawOffset)
    const limit = yield* decodeArgument(channel, pageLimitSchema, rawLimit)
    return yield* (yield* WorkspaceFileService).readPage({ projectPath, path, offset, limit })
  })
}

export function writeWorkspaceFileOperation(rawInput: unknown) {
  return Effect.gen(function* () {
    const channel = 'workspace-files:write'
    const input = yield* decodeArgument(channel, workspaceFileWriteInputSchema, rawInput)
    const projectPath = yield* authorizedProject(channel, input.projectPath)
    const workspaceFiles = yield* WorkspaceFileService
    return yield* finishing(projectPath, workspaceFiles.writeFile({ ...input, projectPath }), saved)
  })
}

export function applyWorkspaceDocumentEditsOperation(rawInput: unknown) {
  return Effect.gen(function* () {
    const channel = 'workspace-files:apply-document-edits'
    const input = yield* decodeArgument(channel, workspaceDocumentApplyInputSchema, rawInput)
    yield* Effect.try({
      try: () => assertBoundedDocumentEditWorkload(input),
      catch: (error) => (error instanceof Error ? error : new Error(String(error))),
    })
    const projectPath = yield* authorizedProject(channel, input.projectPath)
    const workspaceFiles = yield* WorkspaceFileService
    return yield* finishing(
      projectPath,
      workspaceFiles.applyDocumentEdits({ ...input, projectPath }),
      saved,
    )
  })
}

export function createWorkspaceEntryOperation(rawInput: unknown) {
  return Effect.gen(function* () {
    const channel = 'workspace-files:create-entry'
    const input = yield* decodeArgument(channel, workspaceEntryCreateInputSchema, rawInput)
    const projectPath = yield* authorizedProject(channel, input.projectPath)
    const workspaceFiles = yield* WorkspaceFileService
    return yield* finishing(
      projectPath,
      workspaceFiles.createEntry({ ...input, projectPath }),
      always,
    )
  })
}

type ExistingEntryMutation = 'moveEntry' | 'duplicateEntry' | 'trashEntry'

function mutateExistingEntry(
  channel: IpcInvokeChannel,
  mutation: ExistingEntryMutation,
  rawInput: unknown,
) {
  return Effect.gen(function* () {
    const input = yield* decodeArgument(channel, workspaceEntryMutationInputSchema, rawInput)
    const projectPath = yield* authorizedProject(channel, input.projectPath)
    const workspaceFiles = yield* WorkspaceFileService
    return yield* finishing(
      projectPath,
      workspaceFiles[mutation]({ ...input, projectPath }),
      always,
    )
  })
}

export function moveWorkspaceEntryOperation(rawInput: unknown) {
  return mutateExistingEntry('workspace-files:move-entry', 'moveEntry', rawInput)
}

export function duplicateWorkspaceEntryOperation(rawInput: unknown) {
  return mutateExistingEntry('workspace-files:duplicate-entry', 'duplicateEntry', rawInput)
}

export function trashWorkspaceEntryOperation(rawInput: unknown) {
  return mutateExistingEntry('workspace-files:trash-entry', 'trashEntry', rawInput)
}

/**
 * `@`-mention suggestions: the files whose names match, never folders. The composer asks in its
 * project or in a Chat's folder, both workspaces the Host authorizes.
 */
export function suggestComposerFilesOperation(rawProjectPath: unknown, rawQuery: unknown) {
  // A Session folder that is gone has no file to mention; the Files panel says why.
  return whenFolderMissing(
    rawProjectPath,
    Effect.gen(function* () {
      const channel = 'composer:file-suggest'
      const query = yield* decodeArgument(channel, Schema.String, rawQuery)
      const projectPath = yield* authorizedProject(channel, rawProjectPath)
      const entries = yield* (yield* WorkspaceFileService).searchFiles({
        projectPath,
        query,
        limit: COMPOSER.FILE_SUGGEST_LIMIT,
      })
      return entries.map((entry) => ({ ...entry, isDirectory: false }))
    }),
    () => [],
  )
}
