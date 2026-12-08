import { fromPartial } from '@total-typescript/shoehorn'
import type { TerminalAttachResult } from '@shared/types/terminal'
import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import { describe, expect, it, vi } from 'vitest'
import { TerminalService, type TerminalServiceShape } from '../../ports/terminal-service'
import { WorkspaceFileService } from '../../ports/workspace-file-service'
import { WorkspaceProjectAuthorization } from '../../ports/workspace-project-authorization'
import type { HostMachineConnection } from '../host-machine-connection'
import { dispatchHostMachineRequest } from '../host-ui-machine-work-dispatcher'
import { NoopTerminalEventSinkLayer, NoopTerminalServiceLayer } from './terminal-service-test-layer'

/** The workspace file services machine work names; no terminal request reaches them. */
const unusedFileServices = Layer.mergeAll(
  Layer.succeed(WorkspaceFileService, fromPartial({})),
  Layer.succeed(WorkspaceProjectAuthorization, fromPartial({})),
)

const connection = fromPartial<HostMachineConnection>({
  connectionId: 'connection-abort',
  onClose: () => () => undefined,
})

/**
 * A two-step service call: it waits on `gate`, then records `step`. The desktop app's connection
 * aborts the request in between, as when the app quits or dies during the call.
 */
async function abortBetweenSteps(
  channel: string,
  args: readonly unknown[],
  override: (gate: () => Promise<void>, step: () => void) => Partial<TerminalServiceShape>,
) {
  const gate = Promise.withResolvers<void>()
  const entered = Promise.withResolvers<void>()
  const step = vi.fn()
  const enter = () => {
    entered.resolve()
    return gate.promise
  }
  const service = Layer.effect(
    TerminalService,
    Effect.map(Effect.service(TerminalService), (noop) => ({ ...noop, ...override(enter, step) })),
  ).pipe(Layer.provide(NoopTerminalServiceLayer))
  const controller = new AbortController()
  const settled = Effect.runPromise(
    dispatchHostMachineRequest({
      caller: { callerId: 'gui:local-user' },
      channel,
      args: args.map((value) =>
        value === undefined ? { kind: 'undefined' as const } : { kind: 'value' as const, value },
      ),
      context: { connection, negotiatedRevision: 34, signal: controller.signal },
    }).pipe(
      Effect.provide(Layer.mergeAll(service, NoopTerminalEventSinkLayer, unusedFileServices)),
    ),
  ).then(
    () => 'answered',
    () => 'aborted',
  )
  await entered.promise
  controller.abort(new Error('The desktop app quit.'))
  gate.resolve()
  return { step, settled }
}

describe('terminal requests the desktop app abandons mid-call', () => {
  it('finishes the quit close-all after the connection aborts', async () => {
    const { step, settled } = await abortBetweenSteps('terminal:close-all', [], (gate, step) => ({
      closeAll: () => Effect.promise(gate).pipe(Effect.andThen(Effect.sync(step))),
    }))

    await settled
    expect(step).toHaveBeenCalledOnce()
  })

  it('finishes a terminal close after the connection aborts', async () => {
    const { step, settled } = await abortBetweenSteps(
      'terminal:close',
      ['session-1', 'main', false],
      (gate, step) => ({
        close: () => Effect.promise(gate).pipe(Effect.andThen(Effect.sync(step))),
      }),
    )

    await settled
    expect(step).toHaveBeenCalledOnce()
  })

  it('lets a read stop when the connection aborts', async () => {
    const { step, settled } = await abortBetweenSteps(
      'terminal:get-activity-snapshot',
      [],
      (gate, step) => ({
        getActivitySnapshot: () =>
          Effect.promise(gate).pipe(
            Effect.andThen(Effect.sync(step)),
            Effect.as({ revision: 1, summaries: [], truncated: false }),
          ),
      }),
    )

    await expect(settled).resolves.toBe('aborted')
    expect(step).not.toHaveBeenCalled()
  })

  it('detaches the page of an open that finished after its connection closed', async () => {
    const detached: string[] = []
    const { step, settled } = await abortBetweenSteps(
      'terminal:open',
      [{ ownerKey: 'session-1', terminalId: 'main', cwd: '/repo', cols: 80, rows: 24 }, '7.0'],
      (gate, step) => ({
        open: () =>
          Effect.promise(gate).pipe(
            Effect.andThen(Effect.sync(step)),
            Effect.as(fromPartial<TerminalAttachResult>({ running: true })),
          ),
        detachSurface: (surfaceId) => Effect.sync(() => detached.push(surfaceId)),
      }),
    )

    await settled
    expect(step).toHaveBeenCalledOnce()
    expect(detached).toEqual(['connection-abort/7.0'])
  })
})
