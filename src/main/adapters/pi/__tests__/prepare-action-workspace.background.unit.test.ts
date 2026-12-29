import { mkdir, mkdtemp, realpath, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { WorktreeLaunchProgress } from '@shared/types/background-run'
import { SessionId } from '@shared/types/brand'
import type { WorkspacePreparation } from '@shared/types/workspace-preparation'
import { fromPartial } from '@total-typescript/shoehorn'
import * as Effect from 'effect/Effect'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { ActionRunWorkspace } from '../../../ports/action-run-service'
import type { AgentKernelRunInput } from '../../../ports/agent-kernel-service'
import type { WorkspacePreparationServiceShape } from '../../../ports/workspace-preparation-service'
import type { SessionWorktreeSetupDispatchOptions } from '../agent-kernel/session-worktree-setup-dispatch'

const mocks = vi.hoisted(() => ({ birth: vi.fn() }))
vi.mock('../agent-kernel/session-worktree-birth', () => ({
  ensureSessionWorktreeProjectPath: mocks.birth,
}))

import { prepareActionWorkspace } from '../prepare-action-workspace'

describe('prepareActionWorkspace background setup and output tail', () => {
  const projectPaths: string[] = []
  afterEach(async () => {
    await Promise.all(
      projectPaths.splice(0).map((dir) => rm(dir, { recursive: true, force: true })),
    )
  })

  async function makeWorktreeFixture(prefix: string) {
    const projectPath = await realpath(await mkdtemp(join(tmpdir(), prefix)))
    projectPaths.push(projectPath)
    const workspacePath = join(projectPath, 'worktree')
    await mkdir(workspacePath)
    mocks.birth.mockImplementation(
      async (_session, options: SessionWorktreeSetupDispatchOptions) => {
        await options.onSetupPending?.({
          session: fromPartial({ id: SessionId('session'), projectPath }),
          primaryPath: projectPath,
          worktreePath: workspacePath,
          setupGeneration: 'birth',
        })
        return workspacePath
      },
    )
    return { projectPath, workspacePath }
  }

  it('starts background setup via startSetup without blocking on requireSetup', async () => {
    const { projectPath, workspacePath } = await makeWorktreeFixture('action-bg-setup-')
    const startSetup = vi.fn(() => Effect.succeed(fromPartial<WorkspacePreparation>({})))
    const requireSetup = vi.fn(() => Effect.succeed(undefined))
    const progressEvents: unknown[] = []
    const bgPreparation = fromPartial<WorkspacePreparation>({
      revision: 3,
      setup: { status: 'idle' },
      snapshot: {
        profile: { id: 'default' },
        definitions: [
          {
            definition: {
              id: 'setup-bg',
              profileId: 'default',
              phase: 'setup',
              runInBackground: true,
            },
            review: 'enabled',
          },
        ],
      },
    })

    await Effect.runPromise(
      prepareActionWorkspace(
        fromPartial<AgentKernelRunInput>({
          session: { id: SessionId('session'), projectPath, workspaceKind: 'worktree' },
          signal: new AbortController().signal,
          onWorktreeLaunch: (event: WorktreeLaunchProgress) => progressEvents.push(event),
        }),
        {
          workspaces: {
            getBound: () =>
              Effect.succeed({
                id: 'workspace',
                projectPath,
                workingPath: workspacePath,
                pending: false,
                kind: 'managed-worktree',
                worktreeBranch: 'feature',
              }),
          },
          preparation: fromPartial<WorkspacePreparationServiceShape>({
            capture: () => Effect.succeed(fromPartial({})),
            read: () => Effect.succeed(bgPreparation),
            startSetup,
            requireSetup,
            inspectWorkspaceGeneration: () => Effect.succeed({ status: 'current' as const }),
            owesSetupAfterRunBirth: () => Effect.succeed(false),
            environment: () => Effect.succeed({}),
          }),
        },
      ),
    )

    expect(startSetup).toHaveBeenCalledOnce()
    expect(requireSetup).not.toHaveBeenCalled()
    expect(progressEvents).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          stage: 'running-setup',
          label: 'Project setup running in background',
          completesStep: true,
        }),
      ]),
    )
  })

  it('does not re-call startSetup or block when a background setup is already running', async () => {
    const { projectPath, workspacePath } = await makeWorktreeFixture('action-bg-running-')
    const startSetup = vi.fn(() => Effect.succeed(fromPartial<WorkspacePreparation>({})))
    const requireSetup = vi.fn(() => Effect.succeed(undefined))
    const progressEvents: unknown[] = []
    const runningPrep = fromPartial<WorkspacePreparation>({
      revision: 4,
      setup: { status: 'running' },
      snapshot: {
        profile: { id: 'default' },
        definitions: [
          {
            definition: {
              id: 'setup-bg',
              profileId: 'default',
              phase: 'setup',
              runInBackground: true,
            },
            review: 'enabled',
          },
        ],
      },
    })

    await Effect.runPromise(
      prepareActionWorkspace(
        fromPartial<AgentKernelRunInput>({
          session: { id: SessionId('session'), projectPath, workspaceKind: 'worktree' },
          signal: new AbortController().signal,
          onWorktreeLaunch: (event: WorktreeLaunchProgress) => progressEvents.push(event),
        }),
        {
          workspaces: {
            getBound: () =>
              Effect.succeed({
                id: 'workspace',
                projectPath,
                workingPath: workspacePath,
                pending: false,
                kind: 'managed-worktree',
                worktreeBranch: 'feature',
              }),
          },
          preparation: fromPartial<WorkspacePreparationServiceShape>({
            capture: () => Effect.succeed(fromPartial({})),
            read: () => Effect.succeed(runningPrep),
            startSetup,
            requireSetup,
            inspectWorkspaceGeneration: () => Effect.succeed({ status: 'current' as const }),
            owesSetupAfterRunBirth: () => Effect.succeed(false),
            environment: () => Effect.succeed({}),
          }),
        },
      ),
    )

    expect(startSetup).not.toHaveBeenCalled()
    expect(requireSetup).not.toHaveBeenCalled()
    expect(progressEvents).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          stage: 'running-setup',
          label: 'Project setup running in background',
          completesStep: true,
        }),
      ]),
    )
  })

  it('still gates on requireSetup when a background setup requires review or previously failed', async () => {
    for (const scenario of [
      { status: 'review-required' as const, review: 'required' as const },
      { status: 'failed' as const, review: 'enabled' as const },
    ]) {
      const { projectPath, workspacePath } = await makeWorktreeFixture('action-bg-gate-')
      const startSetup = vi.fn(() => Effect.succeed(fromPartial<WorkspacePreparation>({})))
      const requireSetup = vi.fn(() => Effect.succeed(undefined))
      const gatedPrep = fromPartial<WorkspacePreparation>({
        revision: 2,
        setup: { status: scenario.status },
        snapshot: {
          profile: { id: 'default' },
          definitions: [
            {
              definition: {
                id: 'setup-bg',
                profileId: 'default',
                phase: 'setup',
                runInBackground: true,
              },
              review: scenario.review,
            },
          ],
        },
      })

      await Effect.runPromise(
        prepareActionWorkspace(
          fromPartial<AgentKernelRunInput>({
            session: { id: SessionId('session'), projectPath, workspaceKind: 'worktree' },
            signal: new AbortController().signal,
          }),
          {
            workspaces: {
              getBound: () =>
                Effect.succeed({
                  id: 'workspace',
                  projectPath,
                  workingPath: workspacePath,
                  pending: false,
                  kind: 'managed-worktree',
                  worktreeBranch: 'feature',
                }),
            },
            preparation: fromPartial<WorkspacePreparationServiceShape>({
              capture: () => Effect.succeed(fromPartial({})),
              read: () => Effect.succeed(gatedPrep),
              startSetup,
              requireSetup,
              inspectWorkspaceGeneration: () => Effect.succeed({ status: 'current' as const }),
              owesSetupAfterRunBirth: () => Effect.succeed(false),
              environment: () => Effect.succeed({}),
            }),
          },
        ),
      )

      expect(startSetup).not.toHaveBeenCalled()
      expect(requireSetup).toHaveBeenCalledOnce()
    }
  })

  it('forwards live setup output tail chunks to onWorktreeLaunch', async () => {
    const { projectPath, workspacePath } = await makeWorktreeFixture('action-tail-setup-')
    const emitted: unknown[] = []
    const blockingPrep = fromPartial<WorkspacePreparation>({
      revision: 1,
      setup: { status: 'idle' },
      snapshot: {
        profile: { id: 'default' },
        definitions: [
          {
            definition: { id: 'setup-0', profileId: 'default', phase: 'setup' },
            review: 'enabled',
          },
        ],
      },
    })

    await Effect.runPromise(
      prepareActionWorkspace(
        fromPartial<AgentKernelRunInput>({
          session: { id: SessionId('session'), projectPath, workspaceKind: 'worktree' },
          signal: new AbortController().signal,
          onWorktreeLaunch: (event: WorktreeLaunchProgress) => emitted.push(event),
        }),
        {
          workspaces: {
            getBound: () =>
              Effect.succeed({
                id: 'workspace',
                projectPath,
                workingPath: workspacePath,
                pending: false,
                kind: 'managed-worktree',
                worktreeBranch: 'feature',
              }),
          },
          preparation: fromPartial<WorkspacePreparationServiceShape>({
            capture: () => Effect.succeed(fromPartial({})),
            read: () => Effect.succeed(blockingPrep),
            requireSetup: (
              _workspace: ActionRunWorkspace,
              options?: { readonly onOutputTail?: (lines: readonly string[]) => void },
            ) =>
              Effect.sync(() => {
                options?.onOutputTail?.(['bun install', 'done in 1.4s'])
              }),
            inspectWorkspaceGeneration: () => Effect.succeed({ status: 'current' as const }),
            owesSetupAfterRunBirth: () => Effect.succeed(false),
            environment: () => Effect.succeed({}),
          }),
        },
      ),
    )

    expect(emitted).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          stage: 'running-setup',
          setupOutputTail: ['bun install', 'done in 1.4s'],
        }),
      ]),
    )
  })
})
