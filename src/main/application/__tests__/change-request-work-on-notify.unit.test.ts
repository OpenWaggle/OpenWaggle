import { SessionId } from '@shared/types/brand'
import { fromPartial } from '@total-typescript/shoehorn'
import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { ChangeRequestSessionWorkspaces } from '../../ports/change-request-session-workspaces'
import { LinkedChangeRequestRepository } from '../../ports/linked-change-request-repository'
import type { WorkOnChangeRequestDependencies } from '../change-request-work-on-flow'

const mocks = vi.hoisted(() => ({
  publishSessionHostEvent: vi.fn(),
  workOnChangeRequestWith: vi.fn(),
}))

vi.mock('../../session-host/session-host-events', () => ({
  publishSessionHostEvent: mocks.publishSessionHostEvent,
}))

vi.mock('../change-request-work-on-flow', () => ({
  workOnChangeRequestWith: mocks.workOnChangeRequestWith,
}))

const SESSION_ID = SessionId('session-fork-pr')

async function runNameBranch(namedResult: Effect.Effect<boolean, unknown>) {
  mocks.workOnChangeRequestWith.mockImplementation(
    (_url: string, deps: WorkOnChangeRequestDependencies<unknown, unknown>) =>
      deps.nameWorktreeBranch(SESSION_ID, 'pr-8-patch'),
  )
  const { workOnChangeRequest } = await import('../change-request-work-on')
  const workspacesLayer = Layer.succeed(
    ChangeRequestSessionWorkspaces,
    fromPartial({ nameWorktreeBranch: () => namedResult }),
  )
  const linksLayer = Layer.succeed(LinkedChangeRequestRepository, fromPartial({}))
  return Effect.runPromise(
    workOnChangeRequest('https://github.com/acme/widgets/pull/8', fromPartial({})).pipe(
      Effect.provide(Layer.merge(workspacesLayer, linksLayer)),
    ),
  )
}

// Issue #796: naming a pending worktree branch after session creation must notify open windows
// only when the rename actually updated a pending workspace.
describe('workOnChangeRequest nameBranch notification', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('publishes session-list-changed when nameWorktreeBranch returns true', async () => {
    await expect(runNameBranch(Effect.succeed(true))).resolves.toBe(true)

    expect(mocks.publishSessionHostEvent).toHaveBeenCalledTimes(1)
    expect(mocks.publishSessionHostEvent).toHaveBeenCalledWith({
      kind: 'session-list-changed',
      sessionId: SESSION_ID,
      change: 'updated',
    })
  })

  it('does not publish session-list-changed when nameWorktreeBranch returns false', async () => {
    await expect(runNameBranch(Effect.succeed(false))).resolves.toBe(false)

    expect(mocks.publishSessionHostEvent).not.toHaveBeenCalled()
  })
})
