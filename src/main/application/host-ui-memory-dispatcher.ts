import { match } from '@diegogbrisa/ts-match'
import { memoryNotesCommandSchema, memoryNotesScopeSchema } from '@shared/schemas/memory-notes-page'
import type { HostBackedGuiChannel } from '@shared/types/host-ui-protocol'
import * as Effect from 'effect/Effect'
import { memoryActivityCounts } from './memory/memory-activity'
import { manageMemoryNotes } from './memory/notes-management'
import { listMemoryNotesPage } from './memory/notes-page'
import { requireHostUiArgCount } from './host-ui-operation-validation'
import { decodeSessionOperationArgument } from './host-ui-session-operation-validation'

type MemoryChannel = Extract<HostBackedGuiChannel, `memory:${string}`>

export function isHostUiMemoryChannel(channel: HostBackedGuiChannel): channel is MemoryChannel {
  return channel.startsWith('memory:')
}

/** Settings > Memory's notes page (#622 decision 20), served where the notes live. */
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
    .exhaustive()
}
