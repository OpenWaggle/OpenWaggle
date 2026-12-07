import { SessionId } from '@shared/types/brand'
import { fromPartial } from '@total-typescript/shoehorn'
import { Layer } from 'effect'
import * as Effect from 'effect/Effect'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { InlineVisualizationService } from '../../ports/inline-visualization-service'
import { SessionRepository, type SessionRepositoryShape } from '../../ports/session-repository'
import { resolveLocalSessionHostPaths } from '../../session-host/local-session-paths'
import {
  configureGuiSessionCommandClient,
  retireGuiSessionCommandClientForUpgrade,
} from '../gui-session-command-router'
import { readInlineVisualizationSourceOperation } from '../inline-visualization-source-read'
import { readInlineVisualizationSource } from '../inline-visualization-source-service'

const { executeConfiguredHostUi } = vi.hoisted(() => ({ executeConfiguredHostUi: vi.fn() }))
vi.mock('../configured-host-ui-client', () => ({ executeConfiguredHostUi }))

const sessionId = SessionId('visualization-worktree-session')
const sourcePath = '/session-worktree/.openwaggle/visualizations/map.html'
const ownerSession = {
  id: sessionId,
  title: 'Worktree visualization',
  projectPath: '/opened-checkout',
  createdAt: 1,
  updatedAt: 1,
  environmentMode: 'worktree',
  worktreePath: '/session-worktree',
} as const
const LOADED = { status: 'loaded', contents: '<main>Worktree</main>', sizeBytes: 21 } as const

describe('readInlineVisualizationSource in the window', () => {
  beforeEach(() => {
    executeConfiguredHostUi.mockReset()
  })

  afterEach(() => configureGuiSessionCommandClient(null))

  function attachHost(response: unknown) {
    configureGuiSessionCommandClient({
      paths: resolveLocalSessionHostPaths({ userDataRoot: '/isolated-gui' }),
      clientVersion: 'test',
    })
    executeConfiguredHostUi.mockResolvedValue(response)
  }

  function read() {
    return Effect.runPromise(readInlineVisualizationSource({ sessionId, sourcePath }))
  }

  it('reads nothing when no Session Host answers: the window has no Session store (A-F5)', async () => {
    await expect(read()).resolves.toEqual({ status: 'unavailable', reason: 'session-missing' })
    expect(executeConfiguredHostUi).not.toHaveBeenCalled()
  })

  // The Session Host reads the file (ADR 0079); the window relays what it read.
  it('asks the Session Host for the source and relays its answer', async () => {
    attachHost(LOADED)

    await expect(read()).resolves.toEqual(LOADED)
    expect(executeConfiguredHostUi).toHaveBeenCalledWith(
      expect.objectContaining({
        channel: 'inline-visualization:read-source',
        args: [sessionId, sourcePath],
      }),
    )
  })

  it.each([
    { reason: 'an unknown status', response: { status: 'other' } },
    { reason: 'an unknown refusal', response: { status: 'unavailable', reason: 'other' } },
    { reason: 'contents that are not text', response: { ...LOADED, contents: 42 } },
  ])('fails closed when the Host returns $reason', async ({ response }) => {
    attachHost(response)

    await expect(read()).rejects.toThrow()
  })

  it('does not read locally after a Host transport failure', async () => {
    attachHost(LOADED)
    executeConfiguredHostUi.mockRejectedValue(new Error('Host disconnected'))

    await expect(read()).rejects.toThrow()
  })

  it('does not read locally after the Host is retired for upgrade', async () => {
    retireGuiSessionCommandClientForUpgrade()

    await expect(read()).rejects.toThrow()
    expect(executeConfiguredHostUi).not.toHaveBeenCalled()
  })
})

describe('readInlineVisualizationSourceOperation in the Session Host', () => {
  const listByIds = vi.fn<SessionRepositoryShape['listByIds']>()
  const readSource = vi.fn(() => Effect.succeed(LOADED))
  const prepareSession = vi.fn(() => Effect.succeed('/visualizations/session'))
  const layer = Layer.merge(
    Layer.succeed(SessionRepository, fromPartial<SessionRepositoryShape>({ listByIds })),
    Layer.succeed(InlineVisualizationService, {
      prepareSession,
      deleteSession: () => Effect.die(new Error('deleteSession is not used')),
      stageSessionDeletion: () => Effect.die(new Error('stageSessionDeletion is not used')),
      readSource,
    }),
  )

  beforeEach(() => {
    listByIds.mockReset()
    readSource.mockClear()
    prepareSession.mockClear()
  })

  function read(rawSourcePath: unknown = sourcePath) {
    return Effect.runPromise(
      readInlineVisualizationSourceOperation(sessionId, rawSourcePath).pipe(Effect.provide(layer)),
    )
  }

  it.each([
    { environmentMode: 'worktree', projectPath: '/opened-checkout', roots: ['/session-worktree'] },
    { environmentMode: 'local', projectPath: '/opened-checkout', roots: ['/opened-checkout'] },
    { environmentMode: 'local', projectPath: null, roots: [] },
  ] as const)(
    'reads within the owner Session working directory: $environmentMode, project $projectPath',
    async ({ environmentMode, projectPath, roots }) => {
      listByIds.mockReturnValue(
        Effect.succeed([fromPartial({ ...ownerSession, environmentMode, projectPath })]),
      )

      await expect(read()).resolves.toEqual(LOADED)
      // Recovering a deleted folder is the owner check's work; the read never restores one.
      expect(readSource).toHaveBeenCalledWith({
        sessionId,
        sourcePath,
        workspaceRoots: roots,
        readOnly: true,
      })
    },
  )

  it.each([
    { reason: 'no owner', owners: [] },
    { reason: 'a different Session', owners: [{ ...ownerSession, id: 'different-session' }] },
  ])('reads nothing for $reason', async ({ owners }) => {
    listByIds.mockReturnValue(Effect.succeed(owners.map((owner) => fromPartial(owner))))

    await expect(read()).resolves.toEqual({ status: 'unavailable', reason: 'session-missing' })
    expect(readSource).not.toHaveBeenCalled()
  })

  it('refuses a source path that is not a path before it checks the owner', async () => {
    await expect(read('')).rejects.toThrow('Visualization source path must be a non-empty path.')
    expect(listByIds).not.toHaveBeenCalled()
  })
})
