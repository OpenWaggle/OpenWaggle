import * as Effect from 'effect/Effect'
import { describe, expect, it } from 'vitest'
import type { TerminalRootRecord } from '../../../ports/terminal-ownership-journal'
import { makeTerminalJournalWriter } from '../terminal-ownership-roots'

const root = (terminalId: string) => {
  const record: TerminalRootRecord = {
    ownerKey: 'session-1',
    terminalId,
    workingPath: '/repo',
    pid: 100,
    processIdentity: null,
  }
  return record
}

describe('the terminal journal writer', () => {
  it('writes one at a time, skips superseded roots, and drains only after the last write', async () => {
    const written: string[][] = []
    const gates: PromiseWithResolvers<void>[] = []
    const writer = makeTerminalJournalWriter({
      record: (roots) =>
        Effect.promise(() => {
          written.push(roots.map((entry) => entry.terminalId))
          const gate = Promise.withResolvers<void>()
          gates.push(gate)
          return gate.promise
        }),
      readInDoubt: () => Effect.succeed(null),
      recover: () => Effect.void,
    })

    writer.write([root('a')])
    writer.write([root('a'), root('b')])
    writer.write([])
    let drained = false
    const draining = writer.drain().then(() => {
      drained = true
    })
    expect(written).toEqual([['a']])
    gates[0]?.resolve()
    await new Promise((resolve) => setTimeout(resolve, 0))
    // Only the newest roots follow; the closed journal is what the next Host reads.
    expect(written).toEqual([['a'], []])
    expect(drained).toBe(false)
    gates[1]?.resolve()
    await draining
    expect(drained).toBe(true)
  })

  it('writes a failed close again when the Host drains, so the next Host sees it closed', async () => {
    const written: number[] = []
    const writer = makeTerminalJournalWriter({
      record: (roots) =>
        Effect.suspend(() => {
          written.push(roots.length)
          return written.length === 1 ? Effect.fail(new Error('database busy')) : Effect.void
        }),
      readInDoubt: () => Effect.succeed(null),
      recover: () => Effect.void,
    })

    writer.write([])
    await writer.drain()

    expect(written).toEqual([0, 0])
  })

  it('lets a newer write replace a failed one, and gives up after a few tries', async () => {
    const written: number[] = []
    const writer = makeTerminalJournalWriter({
      record: (roots) =>
        Effect.suspend(() => {
          written.push(roots.length)
          return Effect.fail(new Error('disk full'))
        }),
      readInDoubt: () => Effect.succeed(null),
      recover: () => Effect.void,
    })

    writer.write([root('a')])
    await Promise.resolve()
    writer.write([])
    await writer.drain()

    // The failed [a] is never written again; [] is, three more times, then the stop goes on.
    expect(written).toEqual([1, 0, 0, 0, 0])
  })
})
