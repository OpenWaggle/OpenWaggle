import { type ArchivedItemRef, archivedItemKey } from '@shared/types/archived-items'
import { SessionId } from '@shared/types/brand'
import { fromAny } from '@total-typescript/shoehorn'
import * as Effect from 'effect/Effect'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { MemoryProvider, type MemoryProviderShape } from '../../ports/memory-provider'
import { SessionRepository, type SessionRepositoryShape } from '../../ports/session-repository'
import { emptySessionCatalogMethods } from './session-repository-test-support'

const { dispatchLocalSessionCommandMock } = vi.hoisted(() => ({
  dispatchLocalSessionCommandMock: vi.fn(),
}))

vi.mock('../local-session-command-dispatcher', () => ({
  dispatchLocalSessionCommand: dispatchLocalSessionCommandMock,
}))
vi.mock('../../agent/session-cleanup', () => ({ cleanupSessionRun: vi.fn() }))
vi.mock('../../utils/stream-bridge', () => ({
  clearAgentPhase: vi.fn(),
  clearStreamBuffer: vi.fn(),
  emitRunCompleted: vi.fn(),
}))

import { deleteArchivedSessions } from '../host-ui-archived-items-operations'

/**
 * Settings > Archived items deletes the notes the deleted sessions saved when the person ticked it
 * (#622 decision 9), and only theirs.
 */

const ARCHIVED = SessionId('archived')
const RESTORED = SessionId('restored-elsewhere')

const listBySourceSession = vi.fn<MemoryProviderShape['listBySourceSession']>((request) =>
  Effect.succeed(
    fromAny({
      notes: [
        {
          scope: { kind: 'personal' },
          note: { id: `n_${request.sourceSessionId}`, text: 'A note.' },
        },
      ],
    }),
  ),
)
const deleteNotes = vi.fn<MemoryProviderShape['delete']>((request) =>
  Effect.succeed({ deleted: request.ids }),
)

function run(args: readonly unknown[]) {
  // ARCHIVED is archived; RESTORED left the archive before the delete.
  const states = new Map<string, number | null>([
    [archivedItemKey({ kind: 'session', sessionId: ARCHIVED }), 100],
    [archivedItemKey({ kind: 'session', sessionId: RESTORED }), null],
  ])
  const methods = {
    ...emptySessionCatalogMethods,
    readArchivedItemStates: (refs: readonly ArchivedItemRef[]) =>
      Effect.succeed(
        new Map(refs.map((ref) => [archivedItemKey(ref), states.get(archivedItemKey(ref))])),
      ),
  }
  const effect = deleteArchivedSessions(args).pipe(
    Effect.provideService(
      SessionRepository,
      SessionRepository.of(fromAny<SessionRepositoryShape, typeof methods>(methods)),
    ),
    Effect.provideService(
      MemoryProvider,
      MemoryProvider.of(fromAny({ listBySourceSession, delete: deleteNotes })),
    ),
  )
  return Effect.runPromise(fromAny<Effect.Effect<unknown, unknown>, typeof effect>(effect))
}

describe('deleting archived sessions and the notes they saved', () => {
  beforeEach(() => {
    listBySourceSession.mockClear()
    deleteNotes.mockClear()
    dispatchLocalSessionCommandMock
      .mockReset()
      .mockReturnValue(Effect.succeed({ contract: 'local-ui-v1', response: { requestId: 'r' } }))
  })

  it('deletes the notes of the sessions it deleted, and keeps the rest', async () => {
    const result = await run([[ARCHIVED, RESTORED], { deleteSavedNotes: true }])

    expect(result).toMatchObject({
      deleted: [ARCHIVED],
      skipped: [RESTORED],
      savedNotes: { deleted: 1 },
    })
    expect(listBySourceSession.mock.calls).toEqual([[{ sourceSessionId: ARCHIVED }]])
    expect(deleteNotes).toHaveBeenCalledWith({
      scope: { kind: 'personal' },
      ids: [`n_${ARCHIVED}`],
    })
  })

  it('keeps every note unless the person asked', async () => {
    const result = await run([[ARCHIVED]])

    expect(result).not.toHaveProperty('savedNotes')
    expect(listBySourceSession).not.toHaveBeenCalled()
  })

  it('refuses delete options it does not know', async () => {
    await expect(run([[ARCHIVED], { deleteSavedNotes: 'yes' }])).rejects.toThrow(
      'Archived sessions delete options is invalid',
    )
    expect(dispatchLocalSessionCommandMock).not.toHaveBeenCalled()
  })
})
