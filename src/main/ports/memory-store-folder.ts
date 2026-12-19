import { Context, type Effect } from 'effect'
import type { NoteScope } from '../domain/memory/note'
import type { MemoryProviderError } from './memory-provider'

/** The folder a file-based Memory provider keeps one set of notes in. */
export interface MemoryStoreFolder {
  readonly path: string
  /** The person chose it on the Memory page; otherwise it is the default in OpenWaggle's data. */
  readonly chosen: boolean
}

/**
 * Where Comb keeps each set of notes, for the Memory page's folder card (#622 decision 21). Not
 * one of a provider's five operations: a provider that keeps notes elsewhere, such as a server,
 * has no folder, and the runtime then provides no service.
 */
export interface MemoryStoreFoldersShape {
  readonly folderOf: (scope: NoteScope) => Effect.Effect<MemoryStoreFolder, MemoryProviderError>
}

/** Optional: looked up with `Effect.serviceOption`; absent, the page shows no folder card. */
export class MemoryStoreFolders extends Context.Service<
  MemoryStoreFolders,
  MemoryStoreFoldersShape
>()('@openwaggle/MemoryStoreFolders') {}
