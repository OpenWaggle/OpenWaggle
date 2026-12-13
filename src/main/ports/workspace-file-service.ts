import type {
  WorkspaceAbsoluteFileExternalOpenInput,
  WorkspaceExternalEditor,
  WorkspaceFileExternalOpenInput,
} from '@shared/types/workspace-external-editor'
import type {
  WorkspaceContentMatch,
  WorkspaceDocumentApplyInput,
  WorkspaceDocumentApplyResult,
  WorkspaceEntryCreateInput,
  WorkspaceEntryMutationInput,
  WorkspaceEntryMutationResult,
  WorkspaceFileEntry,
  WorkspaceFilePage,
  WorkspaceFileReadResult,
  WorkspaceFileWriteInput,
  WorkspaceFilesChangedEvent,
  WorkspaceFileWriteResult,
  WorkspaceTextEncoding,
} from '@shared/types/workspace-files'
import { Context } from 'effect'
import type { Effect as EffectType } from 'effect/Effect'
import type { WorkspaceFileError } from '../errors'

/**
 * Someone watching a root: in the Session Host, one machine stream of a desktop connection
 * (`host-workspace-file-watch.ts`). The watcher calls `deliver` once per flushed batch and drops
 * a subscriber that reports itself closed.
 */
export interface WorkspaceFileWatchSubscriber {
  readonly id: string
  readonly deliver: (event: WorkspaceFilesChangedEvent) => void
  readonly isClosed: () => boolean
}

export interface WorkspaceFileServiceShape {
  readonly searchFiles: (input: {
    readonly projectPath: string
    readonly query: string
    readonly limit: number
  }) => EffectType<readonly WorkspaceFileEntry[], WorkspaceFileError>
  /**
   * A newer search or a cancel with the same project and `searchOwner` ends a running one, so
   * two windows searching one project do not end each other's search.
   */
  readonly searchContent: (input: {
    readonly projectPath: string
    readonly query: string
    readonly limit: number
    readonly searchOwner?: string
  }) => EffectType<readonly WorkspaceContentMatch[], WorkspaceFileError>
  readonly cancelContentSearch: (input: {
    readonly projectPath: string
    readonly searchOwner?: string
  }) => EffectType<void, WorkspaceFileError>
  readonly readFile: (input: {
    readonly projectPath: string
    readonly path: string
  }) => EffectType<WorkspaceFileReadResult, WorkspaceFileError>
  readonly readFileWithEncoding: (input: {
    readonly projectPath: string
    readonly path: string
    readonly encoding: WorkspaceTextEncoding
  }) => EffectType<WorkspaceFileReadResult, WorkspaceFileError>
  readonly writeFile: (
    input: WorkspaceFileWriteInput,
  ) => EffectType<WorkspaceFileWriteResult, WorkspaceFileError>
  readonly applyDocumentEdits: (
    input: WorkspaceDocumentApplyInput,
  ) => EffectType<WorkspaceDocumentApplyResult, WorkspaceFileError>
  readonly listExternalEditors: () => EffectType<
    readonly WorkspaceExternalEditor[],
    WorkspaceFileError
  >
  readonly openFile: (input: WorkspaceFileExternalOpenInput) => EffectType<void, WorkspaceFileError>
  readonly openAbsoluteFile: (
    input: WorkspaceAbsoluteFileExternalOpenInput,
  ) => EffectType<void, WorkspaceFileError>
  readonly createEntry: (
    input: WorkspaceEntryCreateInput,
  ) => EffectType<WorkspaceEntryMutationResult, WorkspaceFileError>
  readonly moveEntry: (
    input: WorkspaceEntryMutationInput,
  ) => EffectType<WorkspaceEntryMutationResult, WorkspaceFileError>
  readonly duplicateEntry: (
    input: WorkspaceEntryMutationInput,
  ) => EffectType<WorkspaceEntryMutationResult, WorkspaceFileError>
  readonly trashEntry: (
    input: WorkspaceEntryMutationInput,
  ) => EffectType<WorkspaceEntryMutationResult, WorkspaceFileError>
  readonly revealEntry: (input: {
    readonly projectPath: string
    readonly path: string
  }) => EffectType<void, WorkspaceFileError>
  readonly readPage: (input: {
    readonly projectPath: string
    readonly path: string
    readonly offset: number
    readonly limit: number
  }) => EffectType<WorkspaceFilePage, WorkspaceFileError>
  /** Adds a subscriber to the root's watcher, starting it for the first one. */
  readonly watch: (input: {
    readonly projectRoot: string
    readonly subscriber: WorkspaceFileWatchSubscriber
  }) => EffectType<void, WorkspaceFileError>
  /** Removes a subscriber, closing the root's watcher after its last one. */
  readonly unwatch: (input: {
    readonly projectRoot: string
    readonly subscriberId: string
  }) => EffectType<void, WorkspaceFileError>
}

export class WorkspaceFileService extends Context.Service<
  WorkspaceFileService,
  WorkspaceFileServiceShape
>()('@openwaggle/WorkspaceFileService') {}
