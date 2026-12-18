import { match } from '@diegogbrisa/ts-match'
import {
  memoryNotesCommandSchema,
  memoryNotesCopyRequestSchema,
  memoryNotesScopeSchema,
  memoryProviderNotesCountRequestSchema,
} from '@shared/schemas/memory-notes-page'
import {
  memoryImportPreviewRequestSchema,
  memoryNotesImportRequestSchema,
} from '@shared/schemas/memory-note-import'
import type { HostBackedGuiChannel } from '@shared/types/host-ui-protocol'
import * as Effect from 'effect/Effect'
import { memoryActivityCounts } from './memory/memory-activity'
import { manageMemoryNotes } from './memory/notes-management'
import { listMemoryNotesPage } from './memory/notes-page'
import {
  importMemoryNotes,
  listMemoryImportSources,
  previewMemoryImport,
} from './memory/note-import'
import { copyMemoryNotes, memoryProviderNotesCount } from './memory/provider-switch-copy'
import { requireHostUiArgCount } from './host-ui-operation-validation'
import { decodeSessionOperationArgument } from './host-ui-session-operation-validation'

type MemoryChannel = Extract<HostBackedGuiChannel, `memory:${string}`>

export function isHostUiMemoryChannel(channel: HostBackedGuiChannel): channel is MemoryChannel {
  return channel.startsWith('memory:')
}

/**
 * Settings > Memory's notes page (#622 decision 20), the copy when the user switches provider
 * (decisions 5 and 24) and the import from other tools (slice 16), served where the notes live.
 */
export function dispatchHostUiMemoryOperation(channel: MemoryChannel, args: readonly unknown[]) {
  return match(channel)
    .with('memory:list-notes', () =>
      requireHostUiArgCount(args, 1).pipe(
        Effect.andThen(decodeSessionOperationArgument(memoryNotesScopeSchema, args[0])),
        Effect.flatMap((scope) => listMemoryNotesPage(scope)),
      ),
    )
    .with('memory:manage-notes', () =>
      requireHostUiArgCount(args, 1).pipe(
        Effect.andThen(decodeSessionOperationArgument(memoryNotesCommandSchema, args[0])),
        Effect.flatMap((command) => manageMemoryNotes(command)),
      ),
    )
    .with('memory:activity-counts', () =>
      requireHostUiArgCount(args, 0).pipe(Effect.andThen(memoryActivityCounts())),
    )
    .with('memory:provider-notes-count', () =>
      requireHostUiArgCount(args, 1).pipe(
        Effect.andThen(
          decodeSessionOperationArgument(memoryProviderNotesCountRequestSchema, args[0]),
        ),
        Effect.flatMap((choice) => memoryProviderNotesCount(choice)),
      ),
    )
    .with('memory:copy-notes', () =>
      requireHostUiArgCount(args, 1).pipe(
        Effect.andThen(decodeSessionOperationArgument(memoryNotesCopyRequestSchema, args[0])),
        Effect.flatMap((request) => copyMemoryNotes(request)),
      ),
    )
    .with('memory:import-sources', () =>
      requireHostUiArgCount(args, 0).pipe(Effect.andThen(listMemoryImportSources())),
    )
    .with('memory:import-preview', () =>
      requireHostUiArgCount(args, 1).pipe(
        Effect.andThen(decodeSessionOperationArgument(memoryImportPreviewRequestSchema, args[0])),
        Effect.flatMap((request) => previewMemoryImport(request)),
      ),
    )
    .with('memory:import-notes', () =>
      requireHostUiArgCount(args, 1).pipe(
        Effect.andThen(decodeSessionOperationArgument(memoryNotesImportRequestSchema, args[0])),
        Effect.flatMap((request) => importMemoryNotes(request)),
      ),
    )
    .exhaustive()
}
