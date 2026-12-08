import type { TerminalAttachResult } from '@shared/types/terminal'
import { fromPartial } from '@total-typescript/shoehorn'
import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import { describe, expect, it, vi } from 'vitest'
import {
  TerminalOwnershipJournal,
  type TerminalRootRecord,
} from '../../ports/terminal-ownership-journal'
import { TerminalService } from '../../ports/terminal-service'

const factory = vi.hoisted(() => ({
  made: 0,
  events: new Array<string>(),
}))

vi.mock('../terminal/host-terminal-service-factory', () => ({
  createHostTerminalService: (
    _sink: unknown,
    options: { readonly onRootsChanged?: (roots: readonly TerminalRootRecord[]) => void },
  ) => {
    factory.made += 1
    const root: TerminalRootRecord = {
      ownerKey: 'session-1',
      terminalId: 'main',
      workingPath: '/repo',
      pid: 42,
      processIdentity: null,
    }
    return fromPartial({
      open: () =>
        Effect.sync(() => {
          options.onRootsChanged?.([root])
          return fromPartial<TerminalAttachResult>({ running: true })
        }),
      // Stopping the service closes its shells, and the journal with them.
      dispose: async () => {
        factory.events.push('dispose')
        options.onRootsChanged?.([])
      },
    })
  },
}))

const { NodePtyTerminalServiceLive } = await import('../node-pty-terminal-service')

/** The journal, and the database it writes to, which closes when its layer ends. */
const journalOverDatabase = Layer.effect(
  TerminalOwnershipJournal,
  Effect.acquireRelease(
    Effect.succeed(
      TerminalOwnershipJournal.of({
        record: (roots) =>
          Effect.promise(async () => {
            await new Promise((resolve) => setTimeout(resolve, 20))
            factory.events.push(`record ${String(roots.length)}`)
          }),
        readInDoubt: () => Effect.succeed(null),
        recover: () => Effect.void,
      }),
    ),
    () => Effect.sync(() => factory.events.push('database closed')),
  ),
)

describe('the Session Host terminal layer', () => {
  it('makes no service until a terminal is opened, and none at all for a Host that opens none', async () => {
    factory.made = 0
    factory.events.length = 0
    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const service = yield* TerminalService
          expect(service.hasLiveTerminals()).toBe(false)
          yield* service.closeAll()
        }).pipe(
          Effect.provide(NodePtyTerminalServiceLive.pipe(Layer.provide(journalOverDatabase))),
        ),
      ),
    )

    expect(factory.made).toBe(0)
    expect(factory.events).toEqual(['database closed'])
  })

  it('records the clean close in the journal before the database closes', async () => {
    factory.made = 0
    factory.events.length = 0
    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const service = yield* TerminalService
          yield* service.open(fromPartial({ ownerKey: 'session-1', terminalId: 'main' }))
        }).pipe(
          Effect.provide(NodePtyTerminalServiceLive.pipe(Layer.provide(journalOverDatabase))),
        ),
      ),
    )

    expect(factory.made).toBe(1)
    // The open's record was still being written when the Host stopped; the close follows it.
    expect(factory.events).toEqual(['dispose', 'record 1', 'record 0', 'database closed'])
  })
})
