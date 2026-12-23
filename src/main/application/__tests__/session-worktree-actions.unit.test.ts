import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import type { SessionControlMutationRequest } from '@shared/types/session-control'
import type { WorktreeInventoryEntry } from '@shared/types/worktree-inventory'
import { sessionWorktreeBranch } from '@shared/utils/worktree'
import { fromAny } from '@total-typescript/shoehorn'
import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { WorkspaceGenerationCheck } from '../../domain/workspace-generation'
import * as FileSystem from 'effect/FileSystem'
import { ActionRunService } from '../../ports/action-run-service'
import { DesktopServiceBroker } from '../../ports/desktop-service-broker'
import { GitWorktreeService } from '../../ports/git-worktree-service'
import { SessionAuthorizationTargetRepository } from '../../ports/session-authorization-target-repository'
import { TerminalService } from '../../ports/terminal-service'
import { SettingsService } from '../../services/settings-service'
import { SessionProjectionRepository } from '../../ports/session-projection-repository'
import {
  type SessionWorkspaceResource,
  SessionWorkspaceResourceRepository,
} from '../../ports/session-workspace-resource-repository'
import { WorkspacePreparationService } from '../../ports/workspace-preparation-service'

const { listWorktreeInventoryMock, removeHostUiWorktreeMock, createHostUiWorktreeMock } =
  vi.hoisted(() => ({
    listWorktreeInventoryMock: vi.fn(),
    removeHostUiWorktreeMock: vi.fn(),
    createHostUiWorktreeMock: vi.fn(),
  }))

vi.mock('../worktree-inventory', () => ({ listWorktreeInventory: listWorktreeInventoryMock }))
vi.mock('../host-ui-worktree-operation', () => ({
  removeHostUiWorktree: removeHostUiWorktreeMock,
  createHostUiWorktree: createHostUiWorktreeMock,
}))

const { recreateSessionWorktree, removeProjectWorktree } =
  await import('../session-worktree-actions')

const PROJECT = '/repo'
const REQUEST = { contractVersion: 2, requestId: 'request-1', idempotencyKey: 'key-1' } as const

let root = ''
let worktreePath = ''

function entry(overrides: Partial<WorktreeInventoryEntry> = {}) {
  const result: WorktreeInventoryEntry = {
    path: worktreePath,
    projectPath: PROJECT,
    branch: 'openwaggle/session-1',
    managed: true,
    sessions: [
      {
        sessionId: 'session-1',
        title: 'Fix the parser',
        archived: true,
        archivedAt: 1,
        running: false,
        owner: true,
      },
    ],
    blockers: [],
    uncommittedChangeCount: 0,
    unpublishedCommitCount: 0,
    archivedAt: 1,
    group: 'safe',
    attention: [],
    automaticRemoval: { kind: 'not-applicable' },
    ...overrides,
  }
  return result
}

function workspace(overrides: Partial<SessionWorkspaceResource> = {}) {
  const result: SessionWorkspaceResource = {
    id: 'workspace-1',
    projectPath: PROJECT,
    kind: 'managed-worktree',
    workingPath: worktreePath,
    pending: false,
    worktreeBranch: sessionWorktreeBranch('session-1'),
    ...overrides,
  }
  return result
}

function replaced() {
  const check: WorkspaceGenerationCheck = {
    status: 'replaced',
    workspacePath: worktreePath,
    recorded: { device: '1', inode: '2', birthtime: '0' },
    observed: { device: '1', inode: '3', birthtime: '0' },
  }
  return check
}

/**
 * What the inventory read, Settings' removal and the composer's recreate use. They are mocked, so
 * these only satisfy their types: a call into one fails the test.
 */
const unusedServices = Layer.mergeAll(
  Layer.succeed(ActionRunService, fromAny({})),
  Layer.succeed(DesktopServiceBroker, fromAny({})),
  Layer.succeed(TerminalService, fromAny({})),
  Layer.succeed(SettingsService, fromAny({})),
  Layer.succeed(SessionAuthorizationTargetRepository, fromAny({})),
  Layer.succeed(FileSystem.FileSystem, fromAny({})),
)

function layer(bound: SessionWorkspaceResource | null = workspace()) {
  return Layer.mergeAll(
    unusedServices,
    Layer.succeed(
      GitWorktreeService,
      fromAny({
        list: () =>
          Effect.succeed({
            worktrees: [
              { path: PROJECT, branch: 'main', head: 'a', isMain: true },
              { path: worktreePath, branch: 'openwaggle/session-1', head: 'b', isMain: false },
            ],
          }),
      }),
    ),
    Layer.succeed(
      SessionWorkspaceResourceRepository,
      fromAny({
        getBound: () => Effect.succeed(bound),
        listWorkspaceOccupants: () =>
          Effect.succeed([
            { sessionId: 'session-1', sessionProjectPath: PROJECT },
            { sessionId: 'session-queen', sessionProjectPath: PROJECT },
            // A project inside the same repository: its worktrees are listed by Git as well.
            { sessionId: 'session-other', sessionProjectPath: `${PROJECT}/packages/app` },
          ]),
      }),
    ),
    Layer.succeed(
      SessionProjectionRepository,
      fromAny({ getOptional: () => Effect.succeed({ worktreeBaseRef: 'release/1.0' }) }),
    ),
    Layer.succeed(
      WorkspacePreparationService,
      fromAny({
        inspectWorkspaceGeneration: () => Effect.succeed(replaced()),
      }),
    ),
  )
}

function remove(requestPath = worktreePath) {
  const request: SessionControlMutationRequest & {
    readonly command: { readonly operation: 'worktree-remove' }
  } = {
    ...REQUEST,
    command: { operation: 'worktree-remove', path: requestPath, projectPath: PROJECT },
  }
  return Effect.runPromise(removeProjectWorktree(request).pipe(Effect.provide(layer())))
}

function recreate(bound?: SessionWorkspaceResource | null) {
  const request: SessionControlMutationRequest & {
    readonly command: { readonly operation: 'worktree-recreate' }
  } = { ...REQUEST, command: { operation: 'worktree-recreate', sessionId: 'session-1' } }
  return Effect.runPromise(
    recreateSessionWorktree(request).pipe(Effect.provide(layer(bound ?? workspace()))),
  )
}

beforeEach(async () => {
  root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'ow-worktree-actions-')))
  worktreePath = path.join(root, 'session-1')
  await fs.mkdir(worktreePath)
  listWorktreeInventoryMock.mockReset()
  removeHostUiWorktreeMock.mockReset()
  createHostUiWorktreeMock.mockReset()
})

afterEach(async () => {
  await fs.rm(root, { recursive: true, force: true })
})

describe('worktree-remove', () => {
  it('refuses a worktree in use and names the Sessions using it', async () => {
    listWorktreeInventoryMock.mockReturnValue(
      Effect.succeed({
        entries: [
          entry({
            group: 'in-use',
            sessions: [
              {
                sessionId: 'session-queen',
                title: 'Queen',
                archived: false,
                archivedAt: null,
                running: true,
                owner: true,
              },
            ],
          }),
        ],
        problems: [],
      }),
    )

    const response = await remove()

    expect(response.outcome).toMatchObject({
      operation: 'worktree-remove',
      effect: 'rejected',
      code: 'worktree_in_use',
    })
    expect(response.outcome).toHaveProperty('message', expect.stringContaining('“Queen”'))
    expect(removeHostUiWorktreeMock).not.toHaveBeenCalled()
  })

  it('refuses a worktree that needs a decision and names why', async () => {
    listWorktreeInventoryMock.mockReturnValue(
      Effect.succeed({
        entries: [
          entry({
            group: 'decide',
            attention: [{ kind: 'uncommitted-changes', count: 3 }],
            uncommittedChangeCount: 3,
          }),
        ],
        problems: [],
      }),
    )

    const response = await remove()

    expect(response.outcome).toMatchObject({ effect: 'rejected', code: 'worktree_needs_decision' })
    expect(response.outcome).toHaveProperty('message', expect.stringContaining('3'))
    expect(removeHostUiWorktreeMock).not.toHaveBeenCalled()
  })

  it('removes a Safe worktree through the Settings removal, without force', async () => {
    listWorktreeInventoryMock.mockReturnValue(Effect.succeed({ entries: [entry()], problems: [] }))
    removeHostUiWorktreeMock.mockReturnValue(Effect.succeed({ ok: true }))

    const response = await remove()

    expect(listWorktreeInventoryMock).toHaveBeenCalledWith(expect.any(Number), {
      onlyPath: worktreePath,
    })
    expect(removeHostUiWorktreeMock).toHaveBeenCalledWith(PROJECT, { path: worktreePath })
    expect(response.outcome).toEqual({
      operation: 'worktree-remove',
      effect: 'worktree-removed',
      projectPath: PROJECT,
      path: worktreePath,
      branch: 'openwaggle/session-1',
    })
  })

  it("refuses a worktree of another project's Sessions in the same repository", async () => {
    const sessions = entry().sessions.map((session) => ({ ...session, sessionId: 'session-other' }))
    listWorktreeInventoryMock.mockReturnValue(
      Effect.succeed({ entries: [entry({ sessions })], problems: [] }),
    )

    const response = await remove()

    expect(response.outcome).toMatchObject({ effect: 'rejected', code: 'worktree_not_found' })
    expect(removeHostUiWorktreeMock).not.toHaveBeenCalled()
  })

  it('refuses a path that is not a worktree of the project', async () => {
    const response = await remove(path.join(root, 'elsewhere'))

    expect(response.outcome).toMatchObject({ effect: 'rejected', code: 'worktree_not_found' })
    expect(listWorktreeInventoryMock).not.toHaveBeenCalled()
  })
})

describe('worktree-recreate', () => {
  it('refuses, changing nothing, when something is at the path', async () => {
    await fs.writeFile(path.join(worktreePath, 'notes.md'), 'keep me')

    const response = await recreate()

    expect(response.outcome).toMatchObject({
      operation: 'worktree-recreate',
      effect: 'rejected',
      code: 'worktree_path_occupied',
    })
    expect(response.outcome).toHaveProperty(
      'message',
      expect.stringContaining('Nothing was changed'),
    )
    expect(createHostUiWorktreeMock).not.toHaveBeenCalled()
    await expect(fs.readFile(path.join(worktreePath, 'notes.md'), 'utf8')).resolves.toBe('keep me')
  })

  it("rebuilds a missing worktree on the Session's branch and base ref", async () => {
    await fs.rm(worktreePath, { recursive: true })
    createHostUiWorktreeMock.mockReturnValue(Effect.succeed({ ok: true, path: worktreePath }))

    const response = await recreate()

    expect(createHostUiWorktreeMock).toHaveBeenCalledWith(PROJECT, {
      path: worktreePath,
      branch: sessionWorktreeBranch('session-1'),
      baseRef: 'release/1.0',
      sessionId: 'session-1',
    })
    expect(response.outcome).toEqual({
      operation: 'worktree-recreate',
      effect: 'worktree-recreated',
      sessionId: 'session-1',
      path: worktreePath,
    })
  })

  it('refuses a Session that does not work in a managed worktree', async () => {
    const response = await recreate(workspace({ kind: 'local' }))

    expect(response.outcome).toMatchObject({ code: 'session_not_in_managed_worktree' })
    expect(createHostUiWorktreeMock).not.toHaveBeenCalled()
  })
})
