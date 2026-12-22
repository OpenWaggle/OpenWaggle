/**
 * An extension's Memory provider (ADR 0097) as OpenWaggle runs it: the SDK's plain promises inside
 * Effect, each call with an `AbortSignal` and a timeout (3 s to list, 5 s to search, 10 s to
 * write), so a slow or broken provider fails one operation and never holds up a Run. Notes come
 * back in OpenWaggle's model: IDs qualified with the provider key, attributed, defaults filled
 * (`load: 'on-demand'`), text and details capped like Comb's, read-only when the provider or the
 * note says so, and scrubbed of secrets. A note that cannot be read is dropped and logged. The
 * host stands in for what the provider leaves out: `listBySourceSession` filters `list`, a
 * provider without `setLoad` gets pins kept in Settings, and one without `getStatus` is ready.
 */
import { withReturnedNoteScrubbing } from '../../application/memory/secret-scrubbing-memory-provider'
import type { RegisteredExtensionMemoryProvider } from '../../ports/extension-memory-provider-registry'
import type { MemoryProviderShape } from '../../ports/memory-provider'
import type { CoordinatedMemoryProvider, MemoryHostPinsShape } from '../../ports/memory-providers'
import {
  EXTENSION_MEMORY_TIMEOUTS,
  type ExtensionMemoryContext,
  type ExtensionMemoryTimeouts,
  providerStatus,
} from './extension-memory-calls'
import { listBySourceSession, listNotes, searchNotes } from './extension-memory-reads'
import { deleteNotes, saveNote, setLoad } from './extension-memory-writes'

export interface ExtensionMemoryProviderOptions {
  readonly registered: RegisteredExtensionMemoryProvider
  /** Pins for a provider without `setLoad`; without it, such a provider's notes cannot be pinned. */
  readonly hostPins?: MemoryHostPinsShape
  readonly timeouts?: Partial<ExtensionMemoryTimeouts>
}

type Context = ExtensionMemoryContext

/** An extension's provider, ready for the coordinator. */
export function createExtensionMemoryProvider(options: ExtensionMemoryProviderOptions) {
  const { registered } = options
  const context: Context = {
    key: registered.key,
    name: registered.definition.name,
    definition: registered.definition,
    ...(options.hostPins === undefined ? {} : { hostPins: options.hostPins }),
    pinMisses: new Map(),
    timeouts: { ...EXTENSION_MEMORY_TIMEOUTS, ...options.timeouts },
  }
  const provider: MemoryProviderShape = {
    kind: 'extension',
    list: (request) => listNotes(context, request),
    search: (request) => searchNotes(context, request),
    save: (request) => saveNote(context, request),
    delete: (request) => deleteNotes(context, request.scope, request.ids),
    listBySourceSession: (request) =>
      listBySourceSession(context, request.sourceSessionId, request.scope),
    setLoad: (request) => setLoad(context, request.scope, request.id, request.load),
  }
  const coordinated: CoordinatedMemoryProvider = {
    key: registered.key,
    name: registered.definition.name,
    ...(registered.definition.description === undefined
      ? {}
      : { description: registered.definition.description }),
    extensionId: registered.extensionId,
    extensionName: registered.extensionName,
    readOnly: registered.definition.readOnly === true,
    storageKind: registered.definition.storageKind,
    scopes: registered.definition.scopes,
    ...(registered.packageScope === 'project' && registered.projectPath !== undefined
      ? { projectPath: registered.projectPath }
      : {}),
    ...(registered.definition.settingsSectionId === undefined
      ? {}
      : { settingsSectionId: registered.definition.settingsSectionId }),
    provider: withReturnedNoteScrubbing(provider),
    status: () => providerStatus(context),
  }
  return coordinated
}
