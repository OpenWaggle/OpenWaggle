import { SessionId } from '@shared/types/brand'
import { HOST_BACKED_GUI_CHANNELS } from '@shared/types/host-ui-protocol'
import { DEFAULT_SETTINGS } from '@shared/types/settings'
import { fromAny } from '@total-typescript/shoehorn'
import * as Effect from 'effect/Effect'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { SessionRepository } from '../../ports/session-repository'
import {
  SessionResourceRepository,
  type SessionResourceRepositoryShape,
} from '../../ports/session-resource-repository'
import { SettingsService } from '../../services/settings-service'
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

import {
  dispatchHostBackedSessionGuiOperation,
  isHostBackedSessionGuiChannel,
} from '../host-ui-session-operation-dispatcher'

const EXPECTED_SESSION_CHANNELS = [
  'sessions:project-use',
  'sessions:wake-for-pending-reports',
  'sessions:claim-kept-worktree-notices',
  'sessions:acknowledge-kept-worktree-notices',
  'sessions:note-change-state',
  'sessions:revert-note-change',
  'sessions:list-saved-notes',
  'sessions:list-pending-reports',
  'sessions:create-chat',
  'sessions:chat-folder-contents',
  'sessions:chat-folder-files',
  'sessions:owned-chat-folder-count',
  'sessions:move-to-project',
  'sessions:search-tree',
  'sessions:turn-diff-files:list',
  'sessions:query-archived-items',
  'sessions:list-archived-item-refs',
  'sessions:set-archived-items',
  'sessions:delete-archived-sessions',
  'sessions:begin-project-removal',
  'sessions:set-thinking-level',
  'sessions:get-default-thinking-level',
  'sessions:set-default-thinking-level',
  'sessions:regenerate-title',
  'sessions:set-model',
  'sessions:resources:list',
  'sessions:resources:page',
  'sessions:resources:get',
  'sessions:resources:locate-image',
  'sessions:resources:node-page',
  'sessions:resources:list-by-node-ids',
  'sessions:resources:backfill',
  'sessions:resources:host-content',
  'sessions:resources:thumbnail',
  'sessions:resources:retry',
  'sessions:resources:record-change-request',
  'sessions:turn-diff-files:get',
  'sessions:list-projects',
  'sessions:get-detail',
  'sessions:create',
  'sessions:fork-to-new',
  'sessions:clone-to-new',
  'sessions:dismiss-interrupted-run',
  'sessions:delete',
  'sessions:archive',
  'sessions:unarchive',
  'sessions:update-title',
  'sessions:set-authorization-mode',
  'sessions:list-by-ids',
  'sessions:list-page',
  'sessions:list-hive-page',
  'sessions:list-hive-tree-page',
  'sessions:list-archived-branches',
  'sessions:get-tree',
  'sessions:get-workspace',
  'sessions:navigate-tree',
  'sessions:rename-branch',
  'sessions:archive-branch',
  'sessions:restore-branch',
  'sessions:update-tree-ui-state',
  'sessions:turn-checkpoints:list',
  'sessions:turn-diff:get',
  'sessions:pins:list',
  'sessions:pins:pin',
  'sessions:pins:unpin',
  'sessions:pins:move',
] as const

const sessionRepository = SessionRepository.of({
  ...emptySessionCatalogMethods,
  list: (limit) =>
    Effect.succeed([
      {
        id: SessionId('session-1'),
        title: `Session ${String(limit)}`,
        projectPath: '/tmp/project',
        createdAt: 1,
        updatedAt: 2,
      },
    ]),
  listArchivedBranches: () => Effect.succeed([]),
  listArchivedBranchCatalogPage: (limit, cursor) =>
    Effect.succeed({
      sessions: [
        {
          id: SessionId('session-archived-branch'),
          title: `Archived branches ${String(limit)}`,
          projectPath: cursor ?? null,
          createdAt: 1,
          updatedAt: 2,
        },
      ],
    }),
  getTree: () => Effect.succeed(null),
  getWorkspace: () => Effect.succeed(null),
  persistSnapshot: () => Effect.void,
  updateRuntime: () => Effect.void,
  renameBranch: () => Effect.void,
  archiveBranch: () => Effect.void,
  restoreBranch: () => Effect.void,
  updateTreeUiState: () => Effect.void,
  recordActiveRun: () => Effect.void,
  clearActiveRun: () => Effect.void,
  clearInterruptedRuns: () => Effect.void,
  listActiveRunsForRecovery: () => Effect.succeed([]),
  markActiveRunInterrupted: () => Effect.void,
})

function runWithoutRequirements<A>(effect: Effect.Effect<A, unknown, unknown>) {
  const runnableEffect = fromAny<Effect.Effect<A, unknown>, typeof effect>(effect)
  return Effect.runPromise(runnableEffect)
}

describe('Host-backed Session GUI operation dispatcher', () => {
  beforeEach(() => {
    dispatchLocalSessionCommandMock.mockReset().mockReturnValue(
      Effect.succeed({
        contract: 'local-ui-v1',
        response: {
          requestId: 'request-ui',
          effect: 'pinned',
          sessionId: 'session-1',
        },
      }),
    )
  })

  it('leaves resource attach to the attachments area of revision 35', () => {
    expect(isHostBackedSessionGuiChannel('sessions:resources:prepare-attachment')).toBe(false)
  })

  it('covers the complete Session subset of the shared Host UI protocol', () => {
    expect(HOST_BACKED_GUI_CHANNELS.filter(isHostBackedSessionGuiChannel)).toEqual(
      EXPECTED_SESSION_CHANNELS,
    )
  })

  it('dispatches Session resource reads through the Host repository', async () => {
    const findById = vi.fn(() => Effect.succeed(null))
    const partialRepository = { findById }
    const repository = SessionResourceRepository.of(
      fromAny<SessionResourceRepositoryShape, typeof partialRepository>(partialRepository),
    )
    const effect = dispatchHostBackedSessionGuiOperation('sessions:resources:get', [
      SessionId('session-1'),
      'resource-1',
      'images',
      null,
    ]).pipe(Effect.provideService(SessionResourceRepository, repository))

    await expect(runWithoutRequirements(effect)).resolves.toBeNull()
    expect(findById).toHaveBeenCalledWith(SessionId('session-1'), 'resource-1', 'images', null)
  })

  it('validates and dispatches a bounded project catalog page', async () => {
    const settingsService = SettingsService.of({
      get: () =>
        Effect.succeed({
          ...DEFAULT_SETTINGS,
          projectDisplayNames: { '/projects/renamed': 'Older project' },
        }),
      update: () => Effect.void,
      initialize: () => Effect.void,
      flushForTests: () => Effect.void,
    })
    const repository = SessionRepository.of({
      ...sessionRepository,
      listProjectPage: (limit, cursor, search, matchingDisplayNamePaths) =>
        Effect.succeed({
          paths: [
            `/projects/${String(limit)}-${search ?? ''}-${matchingDisplayNamePaths?.join('|') ?? ''}`,
          ],
          ...(cursor === undefined ? {} : { nextCursor: cursor }),
        }),
    })
    const effect = dispatchHostBackedSessionGuiOperation('sessions:list-projects', [
      25,
      '/before',
      ' older ',
    ]).pipe(
      Effect.provideService(SessionRepository, repository),
      Effect.provideService(SettingsService, settingsService),
    )
    await expect(runWithoutRequirements(effect)).resolves.toEqual({
      paths: ['/projects/25-older-/projects/renamed'],
      nextCursor: '/before',
    })
    await expect(
      runWithoutRequirements(
        dispatchHostBackedSessionGuiOperation('sessions:list-projects', [501]).pipe(
          Effect.provideService(SessionRepository, repository),
        ),
      ),
    ).rejects.toThrow('Session page limit must be an integer from 1 to 500.')
    await expect(
      runWithoutRequirements(
        dispatchHostBackedSessionGuiOperation('sessions:list-projects', [
          25,
          undefined,
          'x'.repeat(257),
        ]).pipe(Effect.provideService(SessionRepository, repository)),
      ),
    ).rejects.toThrow('Project search must be at most 256 characters.')
  })

  it('dispatches archived branch catalog pages with a bounded cursor', async () => {
    const effect = dispatchHostBackedSessionGuiOperation('sessions:list-archived-branches', [
      100,
      'next-page',
    ]).pipe(Effect.provideService(SessionRepository, sessionRepository))

    await expect(runWithoutRequirements(effect)).resolves.toEqual({
      sessions: [
        expect.objectContaining({
          id: SessionId('session-archived-branch'),
          title: 'Archived branches 100',
          projectPath: 'next-page',
        }),
      ],
    })
  })

  it('executes Local UI mutations independently from Electron IPC', async () => {
    await expect(
      runWithoutRequirements(
        dispatchHostBackedSessionGuiOperation('sessions:pins:pin', [SessionId('session-1')]),
      ),
    ).resolves.toEqual(expect.objectContaining({ effect: 'pinned' }))

    expect(dispatchLocalSessionCommandMock).toHaveBeenCalledWith(
      expect.objectContaining({
        payload: expect.objectContaining({
          request: expect.objectContaining({
            command: { operation: 'pin', sessionId: SessionId('session-1') },
          }),
        }),
      }),
    )
  })

  it('rejects malformed Host arguments before resolving persistence services', async () => {
    await expect(
      runWithoutRequirements(
        dispatchHostBackedSessionGuiOperation('sessions:update-tree-ui-state', [
          SessionId('session-1'),
          { expandedNodeIds: [''] },
        ]),
      ),
    ).rejects.toThrow('Session node ID must be a non-empty string.')
  })
})
