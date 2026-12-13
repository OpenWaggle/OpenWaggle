import type { TerminalActivitySnapshot } from '@shared/types/terminal'
import * as Effect from 'effect/Effect'
import {
  TerminalNewShellRefusedError,
  type TerminalServiceShape,
} from '../../ports/terminal-service'

/**
 * A terminal service made on the first call that needs a terminal. Until then nothing can be
 * open, so reads answer "no terminals". Closing or detaching has nothing to do, unless the service
 * is being made: then it waits for it, so a quit's close-all cannot miss the first shell. A call
 * that must delete history or fence an owner makes the service, which reaches the history files.
 */
export function makeLazyTerminalService(input: {
  readonly created: () => TerminalServiceShape | null
  /** The service being made, or null when nothing started making it. */
  readonly creating: () => Promise<TerminalServiceShape> | null
  readonly create: () => Promise<TerminalServiceShape>
  readonly emptyActivity: TerminalActivitySnapshot
}) {
  const { created } = input
  /** Runs `use` on the service once made, or does nothing when nothing started making it. */
  const whenMade = <E, R>(use: (service: TerminalServiceShape) => Effect.Effect<void, E, R>) =>
    Effect.suspend<void, E | Error, R>(() => {
      const current = created()
      if (current !== null) return use(current)
      const creating = input.creating()
      if (creating === null) return Effect.void
      return Effect.tryPromise({
        try: () => creating,
        catch: (error) => (error instanceof Error ? error : new Error(String(error))),
      }).pipe(Effect.flatMap(use))
    })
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
    open: (openInput, options) =>
      // Nothing runs before the service exists, so an open that may not start a shell ends here;
      // an attach-only one goes on to answer with the scrollback the history store keeps.
      created() === null &&
      input.creating() === null &&
      openInput.attachOnly !== true &&
      options?.refuseNewShell?.() === true
        ? Effect.fail(new TerminalNewShellRefusedError())
        : withService((current) => current.open(openInput, options)),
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
        : whenMade((current) => current.closeAllForOwner(ownerKey, deleteHistory)),
    closeAllUnderPath: (directoryPath, deleteHistory) =>
      deleteHistory
        ? withService((current) => current.closeAllUnderPath(directoryPath, deleteHistory))
        : whenMade((current) => current.closeAllUnderPath(directoryPath, deleteHistory)),
    runWithMutationFence: (scope, operation) =>
      withService((current) => current.runWithMutationFence(scope, operation)),
    attachSurface: (terminalKey, surfaceId) =>
      withService((current) => current.attachSurface(terminalKey, surfaceId)),
    detachTerminal: (ownerKey, terminalId, surfaceId) =>
      whenMade((current) => current.detachTerminal(ownerKey, terminalId, surfaceId)),
    detachSurface: (surfaceId) => whenMade((current) => current.detachSurface(surfaceId)),
    closeAll: () => whenMade((current) => current.closeAll()),
  }
  return service
}
