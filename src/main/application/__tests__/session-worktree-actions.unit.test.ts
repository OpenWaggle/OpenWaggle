import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import type { SessionControlMutationRequest } from '@shared/types/session-control'
import { sessionWorktreeBranch } from '@shared/utils/worktree'
import * as Effect from 'effect/Effect'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { SessionWorkspaceResource } from '../../ports/session-workspace-resource-repository'
import { PROJECT, entry, layer, paths, workspace } from './session-worktree-actions.test-support'

const {
  listWorktreeInventoryMock,
  readInventoryForUiMock,
  removeHostUiWorktreeMock,
  createHostUiWorktreeMock,
} = vi.hoisted(() => ({
  listWorktreeInventoryMock: vi.fn(),
  readInventoryForUiMock: vi.fn(),
  removeHostUiWorktreeMock: vi.fn(),
  createHostUiWorktreeMock: vi.fn(),
}))

vi.mock('../worktree-inventory', () => ({ listWorktreeInventory: listWorktreeInventoryMock }))
vi.mock('../worktree-inventory-background', () => ({
  hostWorktreeInventoryCache: { readForUi: readInventoryForUiMock },
}))
vi.mock('../host-ui-worktree-operation', () => ({
  removeHostUiWorktree: removeHostUiWorktreeMock,
  createHostUiWorktree: createHostUiWorktreeMock,
}))

const { listProjectWorktrees, recreateSessionWorktree, removeProjectWorktree } =
  await import('../session-worktree-actions')

const REQUEST = { contractVersion: 2, requestId: 'request-1', idempotencyKey: 'key-1' } as const

let root = ''
let worktreePath = ''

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
  Object.assign(paths, { root, worktree: worktreePath })
  await fs.mkdir(worktreePath)
  listWorktreeInventoryMock.mockReset()
  readInventoryForUiMock.mockReset()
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

describe('worktrees-list', () => {
  it("lists only the project's own worktrees and problems in a shared repository", async () => {
    const other = entry({
      path: `${root}/session-other`,
      sessions: entry().sessions.map((session) => ({ ...session, sessionId: 'session-other' })),
    })
    readInventoryForUiMock.mockReturnValue(
      Effect.succeed({
        entries: [
          entry({ reclaimableSpace: { path: worktreePath, reclaimableBytes: 42, measuredAt: 1 } }),
          other,
        ],
        problems: [
          `Could not list worktrees for ${PROJECT}: busy`,
          `Could not list worktrees for ${PROJECT}2: busy`,
        ],
        cachedAt: 7,
      }),
    )

    const outcome = await Effect.runPromise(
      listProjectWorktrees({ operation: 'worktrees-list', projectPath: PROJECT }).pipe(
        Effect.provide(layer()),
      ),
    )

    expect(outcome).toMatchObject({
      operation: 'worktrees-list',
      projectPath: PROJECT,
      problems: [`Could not list worktrees for ${PROJECT}: busy`],
      checkedAt: 7,
    })
    expect(outcome.worktrees).toEqual([
      expect.objectContaining({ path: worktreePath, group: 'safe', reclaimableBytes: 42 }),
    ])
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
