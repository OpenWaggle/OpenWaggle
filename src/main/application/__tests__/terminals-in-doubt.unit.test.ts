import type { TerminalsInDoubt } from '@shared/types/terminal'
import * as Effect from 'effect/Effect'
import { describe, expect, it, vi } from 'vitest'
import { TerminalOwnershipJournal } from '../../ports/terminal-ownership-journal'
import {
  readTerminalsInDoubt,
  recoverTerminalsInDoubt,
  refuseOwnerWithTerminalsInDoubt,
  refusePathWithTerminalsInDoubt,
  TerminalsInDoubtError,
} from '../terminals-in-doubt'

function withJournal<A, E>(
  effect: Effect.Effect<A, E, never>,
  inDoubt: TerminalsInDoubt | null,
  recover = vi.fn(),
) {
  return Effect.runPromise(
    Effect.provideService(effect, TerminalOwnershipJournal, {
      record: () => Effect.void,
      readInDoubt: () => Effect.succeed(inDoubt),
      recover: () => Effect.sync(recover),
    }),
  )
}

const inDoubt: TerminalsInDoubt = {
  ownerKeys: ['session-1'],
  workingPaths: ['/repo/.openwaggle/worktrees/feature'],
  legacy: false,
}

describe('terminals in doubt', () => {
  it('reports nothing on a Host without a terminal journal', async () => {
    await expect(Effect.runPromise(readTerminalsInDoubt())).resolves.toBeNull()
    await expect(Effect.runPromise(refuseOwnerWithTerminalsInDoubt('session-1'))).resolves.toBe(
      undefined,
    )
  })

  it('refuses archive or delete of an owner whose terminals are in doubt, and no other', async () => {
    const refused = withJournal(refuseOwnerWithTerminalsInDoubt('session-1'), inDoubt)
    await expect(refused).rejects.toBeInstanceOf(TerminalsInDoubtError)
    await expect(refused).rejects.toMatchObject({ code: 'terminals_in_doubt' })
    await expect(
      withJournal(refuseOwnerWithTerminalsInDoubt('session-2'), inDoubt),
    ).resolves.toBeUndefined()
  })

  it('refuses removing a folder that holds a terminal in doubt, not a sibling', async () => {
    await expect(
      withJournal(refusePathWithTerminalsInDoubt('/repo/.openwaggle/worktrees'), inDoubt),
    ).rejects.toThrow('Terminals in this worktree')
    await expect(
      withJournal(refusePathWithTerminalsInDoubt('/repo/.openwaggle/worktrees/feature-2'), inDoubt),
    ).resolves.toBeUndefined()
  })

  it('refuses every owner and folder when an older desktop app left terminals in doubt', async () => {
    const legacy = { ownerKeys: [], workingPaths: [], legacy: true }
    await expect(
      withJournal(refuseOwnerWithTerminalsInDoubt('session-9'), legacy),
    ).rejects.toBeInstanceOf(TerminalsInDoubtError)
    await expect(
      withJournal(refusePathWithTerminalsInDoubt('/elsewhere'), legacy),
    ).rejects.toThrow()
  })

  it('records the person attestation through the journal', async () => {
    const recover = vi.fn()
    await withJournal(recoverTerminalsInDoubt(), inDoubt, recover)
    expect(recover).toHaveBeenCalledOnce()
  })
})
