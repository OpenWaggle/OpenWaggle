import { SessionId } from '@shared/types/brand'
import { fromAny, fromPartial } from '@total-typescript/shoehorn'
import * as Effect from 'effect/Effect'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { MemoryProvider, type MemoryProviderShape } from '../../ports/memory-provider'
import { SessionRepository } from '../../ports/session-repository'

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

import { dispatchHostBackedSessionGuiOperation } from '../host-ui-session-operation-dispatcher'
import { isPiSessionDiscoveryPaused } from '../pi-session-discovery-pauses'
import { holdKeptWorktreeNotice } from '../../session-host/kept-worktree-notices'

/**
 * `sessions:delete` and `sessions:begin-project-removal` as the desktop app calls them: removing
 * a project deletes its Sessions without dismissing a discovered Pi file (ADR 0051).
 */

const SESSION_ID = SessionId('session-1')

const savedNote = { scope: { kind: 'personal' }, note: { id: 'n_saved', text: 'Likes tea.' } }
const listBySourceSession = vi.fn<MemoryProviderShape['listBySourceSession']>()
const deleteNotes = vi.fn<MemoryProviderShape['delete']>()
const memoryProvider = MemoryProvider.of(fromPartial({ listBySourceSession, delete: deleteNotes }))

function dispatch(
  channel:
    | 'sessions:delete'
    | 'sessions:begin-project-removal'
    | 'sessions:claim-kept-worktree-notices'
    | 'sessions:acknowledge-kept-worktree-notices',
  args: unknown[],
) {
  // A Session with no Workers: its deletion is the one Host command.
  const effect = dispatchHostBackedSessionGuiOperation(channel, args).pipe(
    Effect.provideService(
      SessionRepository,
      SessionRepository.of(fromPartial({ listHiveSubtree: () => Effect.succeed([]) })),
    ),
    Effect.provideService(MemoryProvider, memoryProvider),
  )
  return Effect.runPromise(fromAny<Effect.Effect<unknown, unknown>, typeof effect>(effect))
}

function deletedCommand() {
  const [call] = dispatchLocalSessionCommandMock.mock.calls
  return call?.[0]?.payload?.request?.command
}

describe('Host UI Session deletion', () => {
  beforeEach(() => {
    listBySourceSession.mockReset().mockReturnValue(Effect.succeed(fromAny({ notes: [savedNote] })))
    deleteNotes
      .mockReset()
      .mockImplementation((request) => Effect.succeed({ deleted: request.ids }))
    dispatchLocalSessionCommandMock.mockReset().mockReturnValue(
      Effect.succeed({
        contract: 'local-ui-v1',
        response: { requestId: 'request-ui', effect: 'session-deleted', sessionId: 'session-1' },
      }),
    )
  })

  it.each([
    ['an array', [true], 'Session delete options are invalid.'],
    ['null', null, 'Session delete options are invalid.'],
    ['a non-boolean flag', { removingProject: 'yes' }, 'must be a boolean'],
    ['a non-boolean notes flag', { deleteSavedNotes: 1 }, 'deleteSavedNotes must be a boolean'],
  ])('refuses delete options that are %s', async (_, options, message) => {
    await expect(dispatch('sessions:delete', [SESSION_ID, options])).rejects.toThrow(message)
    expect(dispatchLocalSessionCommandMock).not.toHaveBeenCalled()
  })

  it.each([
    ['on its own without the project removal flag', [SESSION_ID], {}],
    [
      'with a project removal passed to the deletion itself',
      [SESSION_ID, { removingProject: true }],
      { removingProject: true },
    ],
  ])('deletes a Session %s', async (_, args, removal) => {
    await dispatch('sessions:delete', args)

    expect(deletedCommand()).toEqual({ operation: 'delete', sessionId: SESSION_ID, ...removal })
  })

  it('keeps the notes the Session saved unless the person asked to delete them', async () => {
    await expect(dispatch('sessions:delete', [SESSION_ID])).resolves.toEqual({
      keptChatFolders: [],
    })

    expect(listBySourceSession).not.toHaveBeenCalled()
    expect(deleteNotes).not.toHaveBeenCalled()
  })

  it('deletes the notes the Session saved once the Session is gone, when asked', async () => {
    await expect(
      dispatch('sessions:delete', [SESSION_ID, { deleteSavedNotes: true }]),
    ).resolves.toEqual({ keptChatFolders: [], savedNotes: { deleted: 1 } })

    expect(deletedCommand()).toEqual({ operation: 'delete', sessionId: SESSION_ID })
    expect(listBySourceSession).toHaveBeenCalledWith({ sourceSessionId: SESSION_ID })
    expect(deleteNotes).toHaveBeenCalledWith({ scope: { kind: 'personal' }, ids: ['n_saved'] })
  })

  // #634: the Host kept the worktree of a Session whose project folder is gone.
  it('names the worktree the deletion kept, with the Session it was', async () => {
    dispatchLocalSessionCommandMock.mockReturnValue(
      Effect.succeed({
        contract: 'local-ui-v1',
        response: {
          requestId: 'request-ui',
          effect: 'session-deleted',
          sessionId: 'session-1',
          keptWorktreePath: '/worktrees/session-1',
        },
      }),
    )

    await expect(dispatch('sessions:delete', [SESSION_ID])).resolves.toEqual({
      keptChatFolders: [],
      keptWorktrees: [{ sessionId: SESSION_ID, path: '/worktrees/session-1' }],
    })
  })

  it('hands each worktree startup recovery kept to one window, until it says it named them', async () => {
    holdKeptWorktreeNotice({ sessionId: SESSION_ID, path: '/worktrees/recovered' })

    const claim = await dispatch('sessions:claim-kept-worktree-notices', [])
    expect(claim).toEqual({
      claimId: expect.any(String),
      kept: [{ sessionId: SESSION_ID, path: '/worktrees/recovered' }],
    })
    await expect(dispatch('sessions:claim-kept-worktree-notices', [])).resolves.toEqual({
      claimId: null,
      kept: [],
    })
    const claimId =
      claim !== null && typeof claim === 'object' ? Reflect.get(claim, 'claimId') : null
    await expect(dispatch('sessions:acknowledge-kept-worktree-notices', [claimId])).resolves.toBe(
      true,
    )
    await expect(dispatch('sessions:acknowledge-kept-worktree-notices', [claimId])).resolves.toBe(
      false,
    )
    await expect(dispatch('sessions:acknowledge-kept-worktree-notices', [42])).rejects.toThrow()
  })

  it('keeps the notes of a Session it could not delete', async () => {
    dispatchLocalSessionCommandMock.mockReturnValue(Effect.fail(new Error('Session is busy.')))

    await expect(
      dispatch('sessions:delete', [SESSION_ID, { deleteSavedNotes: true }]),
    ).rejects.toThrow('Session is busy.')
    expect(deleteNotes).not.toHaveBeenCalled()
  })

  it.each([
    ['no project', [], 'Expected 1 Session operation arguments.'],
    ['a number', [42], 'Project path must be a non-empty string.'],
    ['a blank path', ['  '], 'Project path must be a non-empty string.'],
    ['two arguments', ['/project', '/other'], 'Expected 1 Session operation arguments.'],
  ])('refuses to begin a project removal for %s', async (_, args, message) => {
    await expect(dispatch('sessions:begin-project-removal', args)).rejects.toThrow(message)
  })

  it("pauses discovery for the project it begins to remove, by the project's path", async () => {
    await expect(
      dispatch('sessions:begin-project-removal', [' /projects/removed ']),
    ).resolves.toBeUndefined()

    expect(isPiSessionDiscoveryPaused('/projects/removed')).toBe(true)
  })
})
