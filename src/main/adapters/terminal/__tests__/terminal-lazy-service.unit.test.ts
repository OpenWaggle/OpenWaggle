import type { TerminalAttachResult } from '@shared/types/terminal'
import { fromPartial } from '@total-typescript/shoehorn'
import * as Effect from 'effect/Effect'
import { describe, expect, it, vi } from 'vitest'
import {
  TerminalNewShellRefusedError,
  type TerminalServiceShape,
} from '../../../ports/terminal-service'
import { makeLazyTerminalService } from '../terminal-lazy-service'

const EMPTY = { revision: 7, summaries: [], truncated: false }
const SURFACE = fromPartial<Parameters<TerminalServiceShape['detachSurface']>[0]>('c/1.0')

function harness() {
  const made = {
    open: vi.fn(() => Effect.succeed(fromPartial<TerminalAttachResult>({ running: true }))),
    closeAll: vi.fn(() => Effect.void),
    closeAllForOwner: vi.fn(() => Effect.void),
    closeAllUnderPath: vi.fn(() => Effect.void),
    detachSurface: vi.fn(() => Effect.void),
    detachTerminal: vi.fn(() => Effect.void),
    acknowledgeOutput: vi.fn(() => Effect.void),
    getActivitySnapshot: vi.fn(() => Effect.succeed({ ...EMPTY, revision: 9 })),
    hasLiveTerminals: vi.fn(() => true),
  }
  let created: TerminalServiceShape | null = null
  let creating: Promise<TerminalServiceShape> | null = null
  const finishCreating = Promise.withResolvers<void>()
  const create = vi.fn(() => {
    creating ??= finishCreating.promise.then(() => {
      created = fromPartial<TerminalServiceShape>(made)
      return created
    })
    return creating
  })
  const service = makeLazyTerminalService({
    created: () => created,
    creating: () => creating,
    create,
    emptyActivity: EMPTY,
  })
  return { made, create, service, finish: () => finishCreating.resolve() }
}

describe('the terminal service made on first use', () => {
  it('answers reads and lets go of nothing before any terminal call', async () => {
    const { service, create, made } = harness()

    await expect(Effect.runPromise(service.getActivitySnapshot())).resolves.toEqual(EMPTY)
    expect(service.hasLiveTerminals()).toBe(false)
    await Effect.runPromise(service.closeAll())
    await Effect.runPromise(service.detachSurface(SURFACE))
    await Effect.runPromise(service.detachTerminal('session-1', 'main', SURFACE))
    await Effect.runPromise(service.closeAllForOwner('session-1', false))
    await Effect.runPromise(service.closeAllUnderPath('/repo', false))
    await Effect.runPromise(service.acknowledgeOutput('session-1', 'main', 1, 2))

    expect(create).not.toHaveBeenCalled()
    expect(made.closeAll).not.toHaveBeenCalled()
  })

  it('makes the service for an open and for a close that deletes history', async () => {
    const { service, create, made, finish } = harness()
    finish()

    await Effect.runPromise(service.closeAllForOwner('session-1', true))
    expect(create).toHaveBeenCalledOnce()
    expect(made.closeAllForOwner).toHaveBeenCalledWith('session-1', true)
    await Effect.runPromise(service.open(fromPartial({ ownerKey: 'session-1' })))
    expect(made.open).toHaveBeenCalledOnce()
    await expect(Effect.runPromise(service.getActivitySnapshot())).resolves.toMatchObject({
      revision: 9,
    })
    expect(service.hasLiveTerminals()).toBe(true)
  })

  it('waits for a service being made, so a quit close-all reaches its first shell', async () => {
    const { service, made, finish } = harness()
    const opening = Effect.runPromise(service.open(fromPartial({ ownerKey: 'session-1' })))
    let closed = false
    const closing = Effect.runPromise(service.closeAll()).then(() => {
      closed = true
    })
    await Promise.resolve()
    expect(closed).toBe(false)

    finish()
    await opening
    await closing

    expect(made.closeAll).toHaveBeenCalledOnce()
    expect(made.open.mock.invocationCallOrder[0]).toBeLessThan(
      made.closeAll.mock.invocationCallOrder[0] ?? 0,
    )
  })

  it('refuses a new shell while draining without making the service', async () => {
    const { service, create } = harness()

    await expect(
      Effect.runPromise(
        service.open(fromPartial({ ownerKey: 'session-1' }), { refuseNewShell: () => true }),
      ),
    ).rejects.toBeInstanceOf(TerminalNewShellRefusedError)
    expect(create).not.toHaveBeenCalled()
  })
})
