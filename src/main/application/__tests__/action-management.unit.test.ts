import { mkdtemp, realpath, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { ActionManagementRequest } from '@shared/types/action-management'
import type { WorkspacePreparation } from '@shared/types/workspace-preparation'
import { fromPartial } from '@total-typescript/shoehorn'
import * as Effect from 'effect/Effect'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { WorkspaceGenerationCheck } from '../../domain/workspace-generation'
import {
  ActionCatalogService,
  type ActionCatalogServiceShape,
} from '../../ports/action-catalog-service'
import { ActionRunService } from '../../ports/action-run-service'
import { GitWorktreeService } from '../../ports/git-worktree-service'
import { SessionWorkspaceResourceRepository } from '../../ports/session-workspace-resource-repository'
import { TerminalService } from '../../ports/terminal-service'
import { WorkspacePreparationService } from '../../ports/workspace-preparation-service'
import { WorkspaceProjectAuthorization } from '../../ports/workspace-project-authorization'
import { manageProjectActions } from '../action-management'
import { runPlatformEffect } from '../../platform/platform-services'

describe('native action management authority', () => {
  let root = ''
  beforeEach(async () => {
    root = await realpath(await mkdtemp(join(tmpdir(), 'action-api-')))
  })
  afterEach(async () => {
    await rm(root, { recursive: true, force: true })
  })

  function fixture(projectPath = root, pending = false) {
    const start = vi.fn(() => Effect.succeed(fromPartial({ id: 'run' })))
    const read = vi.fn<ActionCatalogServiceShape['read']>(() =>
      Effect.succeed({ revision: 'one', actions: [], profiles: [], preparation: [] }),
    )
    const discover = vi.fn<ActionCatalogServiceShape['discover']>(() =>
      Effect.fail(new Error('Discovery is not part of this test.')),
    )
    const getBound = vi.fn(() =>
      Effect.succeed({
        id: 'bound-workspace',
        projectPath,
        kind: 'local' as const,
        workingPath: pending ? join(root, 'future-worktree') : root,
        pending,
        worktreeBranch: null,
      }),
    )
    const preparationRead = vi.fn(() =>
      Effect.succeed(
        fromPartial<WorkspacePreparation>({
          workspaceId: 'retained',
          cleanup: { status: 'failed' },
        }),
      ),
    )
    const inspectWorkspaceGeneration = vi.fn(() =>
      Effect.succeed<WorkspaceGenerationCheck>({ status: 'current' }),
    )
    const listManagedWorktreeRemovalCandidates = () =>
      Effect.succeed([
        { id: 'retained', projectPath: root, workingPath: root },
        { id: 'unrelated', projectPath: tmpdir(), workingPath: root },
      ])
    const run = (request: ActionManagementRequest) =>
      runPlatformEffect(
        manageProjectActions(request).pipe(
          Effect.provideService(WorkspaceProjectAuthorization, {
            authorize: () => Effect.succeed(root),
          }),
          Effect.provideService(
            SessionWorkspaceResourceRepository,
            fromPartial({ getBound, listManagedWorktreeRemovalCandidates }),
          ),
          Effect.provideService(ActionCatalogService, fromPartial({ read, discover })),
          Effect.provideService(ActionRunService, fromPartial({ start })),
          Effect.provideService(GitWorktreeService, fromPartial({})),
          Effect.provideService(TerminalService, fromPartial({})),
          Effect.provideService(
            WorkspacePreparationService,
            fromPartial({ read: preparationRead, inspectWorkspaceGeneration }),
          ),
        ),
      )
    return { run, start, read, discover, getBound, preparationRead, inspectWorkspaceGeneration }
  }

  it.each(['failed', 'succeeded'] as const)(
    'restores a checkout retained after %s cleanup without a Session while isolating other projects',
    async (status) => {
      const test = fixture()
      test.preparationRead.mockReturnValue(
        Effect.succeed(
          fromPartial<WorkspacePreparation>({ workspaceId: 'retained', cleanup: { status } }),
        ),
      )
      await expect(
        test.run({ scope: { projectPath: root }, operation: { type: 'retained-preparation' } }),
      ).resolves.toMatchObject({
        type: 'retained-preparation',
        workspaces: [{ path: root, preparation: { workspaceId: 'retained', cleanup: { status } } }],
      })
      expect(test.preparationRead).toHaveBeenCalledOnce()
      expect(test.preparationRead).toHaveBeenCalledWith({
        workspaceId: 'retained',
        projectPath: root,
        workspacePath: root,
      })
    },
  )

  // QA round 20: a worktree removed outside OpenWaggle refused every read, and the window logged each.
  it.each(['catalog', 'discover'] as const)(
    'answers a %s read in a Session folder that is gone instead of refusing it',
    async (type) => {
      const test = fixture()
      const gone = join(root, 'removed-worktree')
      test.getBound.mockReturnValue(
        Effect.succeed({
          id: 'bound-workspace',
          projectPath: root,
          kind: 'local' as const,
          workingPath: gone,
          pending: false,
          worktreeBranch: null,
        }),
      )
      // As the catalog adapter fails there: its realpath of the Workspace folder.
      const inGoneFolder = Effect.tryPromise({
        try: () => realpath(gone),
        catch: (error) => (error instanceof Error ? error : new Error(String(error))),
      }).pipe(Effect.andThen(Effect.fail(new Error('The folder was expected to be gone.'))))
      test.read.mockReturnValue(inGoneFolder)
      test.discover.mockReturnValue(inGoneFolder)

      await expect(
        test.run({ scope: { projectPath: root, sessionId: 'session' }, operation: { type } }),
      ).resolves.toEqual({
        type: 'folder-missing',
        message: "This Session's folder no longer exists.",
      })
    },
  )

  it('still refuses a catalog read that failed in a folder that exists', async () => {
    const test = fixture()
    test.read.mockReturnValue(Effect.fail(new Error('The manifest is not valid JSON.')))

    await expect(
      test.run({
        scope: { projectPath: root, sessionId: 'session' },
        operation: { type: 'catalog' },
      }),
    ).rejects.toThrow('The manifest is not valid JSON.')
  })

  const pinnedCleanup = fromPartial<WorkspacePreparation['snapshot']['definitions'][number]>({
    definition: { id: 'cleanup', profileId: 'default', phase: 'cleanup' },
    review: 'enabled',
  })
  function replacedCheckout(test: ReturnType<typeof fixture>) {
    test.inspectWorkspaceGeneration.mockReturnValue(
      Effect.succeed({
        status: 'replaced',
        workspacePath: root,
        recorded: { device: '1', inode: '2', birthtime: '0' },
        observed: { device: '1', inode: '4', birthtime: '0' },
      }),
    )
  }

  it('retains a replaced checkout for Delete anyway even when cleanup previously succeeded', async () => {
    const test = fixture()
    test.preparationRead.mockReturnValue(
      Effect.succeed(
        fromPartial<WorkspacePreparation>({
          workspaceId: 'retained',
          snapshot: { definitions: [pinnedCleanup] },
          cleanup: { status: 'succeeded' },
        }),
      ),
    )
    replacedCheckout(test)

    await expect(
      test.run({ scope: { projectPath: root }, operation: { type: 'retained-preparation' } }),
    ).resolves.toMatchObject({
      workspaces: [
        {
          path: root,
          generationMismatch: true,
          generationMismatchMessage: `This worktree no longer matches the checkout that captured its preparation: ${root} is a different folder from the one that was prepared. Its pinned cleanup cannot run here. Choose Delete anyway to remove this checkout without running that cleanup. Prepared: inode 2, unknown creation time, device 1; found: inode 4, unknown creation time, device 1.`,
          preparation: { cleanup: { status: 'succeeded' } },
        },
      ],
    })
  })

  it('leaves out a replaced checkout whose snapshot pins no cleanup, so Remove works normally', async () => {
    const test = fixture()
    test.preparationRead.mockReturnValue(
      Effect.succeed(
        fromPartial<WorkspacePreparation>({
          workspaceId: 'retained',
          snapshot: { definitions: [] },
          cleanup: { status: 'idle' },
        }),
      ),
    )
    replacedCheckout(test)

    await expect(
      test.run({ scope: { projectPath: root }, operation: { type: 'retained-preparation' } }),
    ).resolves.toMatchObject({ type: 'retained-preparation', workspaces: [] })
  })

  it('lists a replaced checkout without cleanup whose Git removal did not finish, without a mismatch', async () => {
    const test = fixture()
    test.preparationRead.mockReturnValue(
      Effect.succeed(
        fromPartial<WorkspacePreparation>({
          workspaceId: 'retained',
          snapshot: { definitions: [] },
          cleanup: { status: 'skipped' },
        }),
      ),
    )
    replacedCheckout(test)

    const result = await test.run({
      scope: { projectPath: root },
      operation: { type: 'retained-preparation' },
    })
    if (result.type !== 'retained-preparation') throw new Error(`unexpected ${result.type}`)
    expect(result.workspaces).toHaveLength(1)
    const [row] = result.workspaces
    expect(row).toMatchObject({ path: root, preparation: { cleanup: { status: 'skipped' } } })
    expect(row).not.toHaveProperty('generationMismatch')
    expect(row).not.toHaveProperty('generationMismatchMessage')
  })

  it('reads project settings without requiring a Session, but cannot run outside a binding', async () => {
    const test = fixture()
    await expect(
      test.run({ scope: { projectPath: root }, operation: { type: 'catalog' } }),
    ).resolves.toMatchObject({ type: 'catalog' })
    expect(test.read).toHaveBeenCalledWith({
      projectPath: root,
      workspacePath: root,
      workspaceId: null,
    })
    await expect(
      test.run({
        scope: { projectPath: root },
        operation: { type: 'start', actionId: 'test', requestId: 'one' },
      }),
    ).rejects.toThrow('Select a Session')
    expect(test.start).not.toHaveBeenCalled()
  })

  it('derives run identity and directory from the authoritative Session binding', async () => {
    const test = fixture()
    await test.run({
      scope: { projectPath: root, sessionId: 'session' },
      operation: { type: 'start', actionId: 'test', requestId: 'one' },
    })
    expect(test.start).toHaveBeenCalledWith(
      expect.objectContaining({
        workspace: {
          workspaceId: 'bound-workspace',
          workspacePath: root,
          projectPath: root,
          sessionId: 'session',
        },
      }),
    )
  })

  it('manages definitions from the project while a planned worktree does not exist yet', async () => {
    const test = fixture(root, true)
    await test.run({
      scope: { projectPath: root, sessionId: 'session' },
      operation: { type: 'catalog' },
    })
    expect(test.read).toHaveBeenCalledWith({
      workspaceId: 'bound-workspace',
      workspacePath: root,
      projectPath: root,
      sessionId: 'session',
    })
    expect(test.start).not.toHaveBeenCalled()
  })

  it('rejects a Session from another project before executing', async () => {
    const test = fixture(tmpdir())
    await expect(
      test.run({
        scope: { projectPath: root, sessionId: 'other' },
        operation: { type: 'start', actionId: 'test', requestId: 'one' },
      }),
    ).rejects.toThrow('different project')
    expect(test.start).not.toHaveBeenCalled()
  })
})
