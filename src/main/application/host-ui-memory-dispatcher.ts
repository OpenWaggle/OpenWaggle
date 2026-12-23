import { match } from '@openwaggle/ts-match'
import {
  memoryImportPreviewRequestSchema,
  memoryNotesImportRequestSchema,
} from '@shared/schemas/memory-notes-page'
import {
  memoryNoteLinkRequestSchema,
  memoryNoteLinkRevokeRequestSchema,
  memoryNotesCommandSchema,
  memoryNotesCopyRequestSchema,
  memoryNotesScopeSchema,
  memoryProviderKeySchema,
  memoryProvidersUpdateSchema,
} from '@shared/schemas/memory-notes-page'
import type { Schema } from '@shared/schema'
import type { HostBackedGuiChannel } from '@shared/types/host-ui-protocol'
import * as Effect from 'effect/Effect'
import { memoryActivityCounts } from './memory/memory-activity'
import { listMemoryProviders, updateMemoryProviders } from './memory/memory-providers-page'
import {
  importMemoryNotes,
  listMemoryImportSources,
  previewMemoryImport,
} from './memory/note-import'
import { resolveMemoryNoteLink, revokeMemoryNoteLinkScheme } from './memory/note-links'
import { manageMemoryNotes } from './memory/notes-management'
import { listMemoryNotesPage } from './memory/notes-page'
import { copyMemoryNotes, countProviderNotes } from './memory/provider-switch-copy'
import { requireHostUiArgCount } from './host-ui-operation-validation'
import { decodeSessionOperationArgument } from './host-ui-session-operation-validation'

type MemoryChannel = Extract<HostBackedGuiChannel, `memory:${string}`>

export function isHostUiMemoryChannel(channel: HostBackedGuiChannel): channel is MemoryChannel {
  return channel.startsWith('memory:')
}

/** One argument decoded with `schema`, then `run` with it. */
function withArgument<A, I, B, E, R>(
  args: readonly unknown[],
  schema: Schema.Codec<A, I>,
  run: (value: A) => Effect.Effect<B, E, R>,
) {
  return requireHostUiArgCount(args, 1).pipe(
    Effect.andThen(decodeSessionOperationArgument(schema, args[0])),
    Effect.flatMap(run),
  )
}

/**
 * The Memory page (#622 decision 20, ADR 0097): the notes page, the providers that are on, copy
 * between providers and the import from other tools, served where the notes live.
 */
export function dispatchHostUiMemoryOperation(channel: MemoryChannel, args: readonly unknown[]) {
  return match(channel)
    .with('memory:list-notes', () =>
      withArgument(args, memoryNotesScopeSchema, (scope) => listMemoryNotesPage(scope)),
    )
    .with('memory:manage-notes', () =>
      withArgument(args, memoryNotesCommandSchema, (command) => manageMemoryNotes(command)),
    )
    .with('memory:resolve-note-link', () =>
      withArgument(args, memoryNoteLinkRequestSchema, (request) => resolveMemoryNoteLink(request)),
    )
    .with('memory:revoke-note-link-scheme', () =>
      withArgument(args, memoryNoteLinkRevokeRequestSchema, (request) =>
        revokeMemoryNoteLinkScheme(request),
      ),
    )
    .with('memory:activity-counts', () =>
      requireHostUiArgCount(args, 0).pipe(Effect.andThen(memoryActivityCounts())),
    )
    .with('memory:list-providers', () =>
      requireHostUiArgCount(args, 0).pipe(Effect.andThen(listMemoryProviders())),
    )
    .with('memory:update-providers', () =>
      withArgument(args, memoryProvidersUpdateSchema, (update) => updateMemoryProviders(update)),
    )
    .with('memory:provider-notes-count', () =>
      withArgument(args, memoryProviderKeySchema, (providerKey) => countProviderNotes(providerKey)),
    )
    .with('memory:copy-notes', () =>
      withArgument(args, memoryNotesCopyRequestSchema, (request) => copyMemoryNotes(request)),
    )
    .with('memory:import-sources', () =>
      requireHostUiArgCount(args, 0).pipe(Effect.andThen(listMemoryImportSources())),
    )
    .with('memory:import-preview', () =>
      withArgument(args, memoryImportPreviewRequestSchema, (request) =>
        previewMemoryImport(request),
      ),
    )
    .with('memory:import-notes', () =>
      withArgument(args, memoryNotesImportRequestSchema, (request) => importMemoryNotes(request)),
    )
    .exhaustive()
}
