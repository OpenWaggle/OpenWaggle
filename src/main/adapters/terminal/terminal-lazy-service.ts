import type { TerminalActivitySnapshot } from '@shared/types/terminal'
import * as Effect from 'effect/Effect'
import type { TerminalServiceShape } from '../../ports/terminal-service'

/**
 * A terminal service made on the first call that needs a terminal. Until then nothing can be
 * open, so reads answer "no terminals" and closing or detaching has nothing to do. A call that
 * must delete history or fence an owner makes the service, which reaches the history files.
 */
export function makeLazyTerminalService(input: {
  readonly created: () => TerminalServiceShape | null
  readonly create: () => TerminalServiceShape
  readonly emptyActivity: TerminalActivitySnapshot
}) {
  const { created, create } = input
  const service: TerminalServiceShape = {
    getActivitySnapshot: () =>
      created()?.getActivitySnapshot() ?? Effect.succeed(input.emptyActivity),
    hasLiveTerminals: () => created()?.hasLiveTerminals() ?? false,
    open: (openInput) => Effect.suspend(() => create().open(openInput)),
    write: (ownerKey, terminalId, data, identity, intent) =>
      Effect.suspend(() => create().write(ownerKey, terminalId, data, identity, intent)),
    sendInputNow: (ownerKey, terminalId, incarnation) =>
      Effect.suspend(() => create().sendInputNow(ownerKey, terminalId, incarnation)),
    acknowledgeOutput: (ownerKey, terminalId, outputGeneration, endOffset) =>
      Effect.suspend(
        () =>
          created()?.acknowledgeOutput(ownerKey, terminalId, outputGeneration, endOffset) ??
          Effect.void,
      ),
    migrateOwner: (fromOwnerKey, toOwnerKey) =>
      Effect.suspend(() => create().migrateOwner(fromOwnerKey, toOwnerKey)),
    resize: (ownerKey, terminalId, cols, rows) =>
      Effect.suspend(() => create().resize(ownerKey, terminalId, cols, rows)),
    clear: (ownerKey, terminalId) => Effect.suspend(() => create().clear(ownerKey, terminalId)),
    restart: (openInput) => Effect.suspend(() => create().restart(openInput)),
    assessClose: (ownerKey, terminalId) =>
      Effect.suspend(() => create().assessClose(ownerKey, terminalId)),
    close: (ownerKey, terminalId, deleteHistory) =>
      Effect.suspend(() => create().close(ownerKey, terminalId, deleteHistory)),
    closeAllForOwner: (ownerKey, deleteHistory) =>
      Effect.suspend(() => {
        const current = deleteHistory ? create() : created()
        return current?.closeAllForOwner(ownerKey, deleteHistory) ?? Effect.void
      }),
    closeAllUnderPath: (directoryPath, deleteHistory) =>
      Effect.suspend(() => {
        const current = deleteHistory ? create() : created()
        return current?.closeAllUnderPath(directoryPath, deleteHistory) ?? Effect.void
      }),
    runWithMutationFence: (scope, operation) =>
      Effect.suspend(() => create().runWithMutationFence(scope, operation)),
    attachSurface: (terminalKey, surfaceId) =>
      Effect.suspend(() => create().attachSurface(terminalKey, surfaceId)),
    detachTerminal: (ownerKey, terminalId, surfaceId) =>
      Effect.suspend(
        () => created()?.detachTerminal(ownerKey, terminalId, surfaceId) ?? Effect.void,
      ),
    detachSurface: (surfaceId) =>
      Effect.suspend(() => created()?.detachSurface(surfaceId) ?? Effect.void),
    closeAll: () => Effect.suspend(() => created()?.closeAll() ?? Effect.void),
  }
  return service
}
