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
  readonly create: () => Promise<TerminalServiceShape>
  readonly emptyActivity: TerminalActivitySnapshot
}) {
  const { created } = input
  /** Runs `use` on the service, loading and making it first when needed. */
  const withService = <A, E, R>(use: (service: TerminalServiceShape) => Effect.Effect<A, E, R>) =>
    Effect.suspend<A, E | Error, R>(() => {
      const current = created()
      if (current !== null) return use(current)
      return Effect.tryPromise({
        try: input.create,
        catch: (error) => (error instanceof Error ? error : new Error(String(error))),
      }).pipe(Effect.flatMap(use))
    })
  const service: TerminalServiceShape = {
    getActivitySnapshot: () =>
      created()?.getActivitySnapshot() ?? Effect.succeed(input.emptyActivity),
    hasLiveTerminals: () => created()?.hasLiveTerminals() ?? false,
    open: (openInput) => withService((current) => current.open(openInput)),
    write: (ownerKey, terminalId, data, identity, intent) =>
      withService((current) => current.write(ownerKey, terminalId, data, identity, intent)),
    sendInputNow: (ownerKey, terminalId, incarnation) =>
      withService((current) => current.sendInputNow(ownerKey, terminalId, incarnation)),
    acknowledgeOutput: (ownerKey, terminalId, outputGeneration, endOffset) =>
      Effect.suspend(
        () =>
          created()?.acknowledgeOutput(ownerKey, terminalId, outputGeneration, endOffset) ??
          Effect.void,
      ),
    migrateOwner: (fromOwnerKey, toOwnerKey) =>
      withService((current) => current.migrateOwner(fromOwnerKey, toOwnerKey)),
    resize: (ownerKey, terminalId, cols, rows) =>
      withService((current) => current.resize(ownerKey, terminalId, cols, rows)),
    clear: (ownerKey, terminalId) => withService((current) => current.clear(ownerKey, terminalId)),
    restart: (openInput) => withService((current) => current.restart(openInput)),
    assessClose: (ownerKey, terminalId) =>
      withService((current) => current.assessClose(ownerKey, terminalId)),
    close: (ownerKey, terminalId, deleteHistory) =>
      withService((current) => current.close(ownerKey, terminalId, deleteHistory)),
    closeAllForOwner: (ownerKey, deleteHistory) =>
      deleteHistory
        ? withService((current) => current.closeAllForOwner(ownerKey, deleteHistory))
        : Effect.suspend(() => created()?.closeAllForOwner(ownerKey, deleteHistory) ?? Effect.void),
    closeAllUnderPath: (directoryPath, deleteHistory) =>
      deleteHistory
        ? withService((current) => current.closeAllUnderPath(directoryPath, deleteHistory))
        : Effect.suspend(
            () => created()?.closeAllUnderPath(directoryPath, deleteHistory) ?? Effect.void,
          ),
    runWithMutationFence: (scope, operation) =>
      withService((current) => current.runWithMutationFence(scope, operation)),
    attachSurface: (terminalKey, surfaceId) =>
      withService((current) => current.attachSurface(terminalKey, surfaceId)),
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
