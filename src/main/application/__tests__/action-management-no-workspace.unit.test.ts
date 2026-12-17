import type { ActionManagementOperation } from '@shared/types/action-management'
import { fromPartial } from '@total-typescript/shoehorn'
import * as Effect from 'effect/Effect'
import { describe, expect, it, vi } from 'vitest'
import { ActionCatalogService } from '../../ports/action-catalog-service'
import { ActionRunService } from '../../ports/action-run-service'
import { GitWorktreeService } from '../../ports/git-worktree-service'
import { SessionWorkspaceResourceRepository } from '../../ports/session-workspace-resource-repository'
import { TerminalService } from '../../ports/terminal-service'
import { WorkspacePreparationService } from '../../ports/workspace-preparation-service'
import { WorkspaceProjectAuthorization } from '../../ports/workspace-project-authorization'
import { manageProjectActions } from '../action-management'
import { runPlatformEffect } from '../../platform/platform-services'

const SENTENCE = 'This Session has no active Workspace.'

/*
 * QA round 21 (D21-3): a deleted Session has no Workspace. Each read a window still made for it
 * was refused by throwing, which the Host logged as a handler error, four to a deletion.
 */
describe('Project Actions for a Session that has no Workspace', () => {
  function fixture() {
    const services = {
      read: vi.fn(() => Effect.die('The catalog is not read without a Workspace.')),
      discover: vi.fn(() => Effect.die('Nothing is discovered without a Workspace.')),
      list: vi.fn(() => Effect.die('No runs are listed without a Workspace.')),
      start: vi.fn(() => Effect.die('Nothing is started without a Workspace.')),
      readPreparation: vi.fn(() => Effect.die('No preparation is read without a Workspace.')),
    }
    const run = (operation: ActionManagementOperation) =>
      runPlatformEffect(
        manageProjectActions({
          scope: { projectPath: '/project', sessionId: 'deleted-session' },
          operation,
        }).pipe(
          Effect.provideService(WorkspaceProjectAuthorization, {
            authorize: () => Effect.succeed('/project'),
          }),
          Effect.provideService(
            SessionWorkspaceResourceRepository,
            fromPartial({ getBound: () => Effect.succeed(null) }),
          ),
          Effect.provideService(
            ActionCatalogService,
            fromPartial({ read: services.read, discover: services.discover }),
          ),
          Effect.provideService(
            ActionRunService,
            fromPartial({ list: services.list, start: services.start }),
          ),
          Effect.provideService(GitWorktreeService, fromPartial({})),
          Effect.provideService(TerminalService, fromPartial({})),
          Effect.provideService(
            WorkspacePreparationService,
            fromPartial({ read: services.readPreparation }),
          ),
        ),
      )
    return { run, services }
  }

  it.each(['catalog', 'discover', 'runs', 'preparation'] as const)(
    'answers a %s read with the sentence instead of refusing it',
    async (type) => {
      const { run, services } = fixture()

      await expect(run({ type })).resolves.toEqual({ type: 'no-workspace', message: SENTENCE })

      for (const service of Object.values(services)) expect(service).not.toHaveBeenCalled()
    },
  )

  it.each([
    ['a start', { type: 'start', actionId: 'build', requestId: 'request' }],
    ['a stop', { type: 'stop', runId: 'run' }],
    ['a run’s output', { type: 'output', runId: 'run', afterOffset: 0 }],
  ] as const)('still refuses %s, which a person asked for', async (_what, operation) => {
    const { run, services } = fixture()

    await expect(run(operation)).rejects.toThrow(SENTENCE)

    expect(services.start).not.toHaveBeenCalled()
  })
})
