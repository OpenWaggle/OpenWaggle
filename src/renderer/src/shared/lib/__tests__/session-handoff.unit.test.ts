import { SessionId } from '@shared/types/brand'
import { SESSION_CONTROL_CONTRACT_VERSION } from '@shared/types/session-control'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const { mutateSessionControl } = vi.hoisted(() => ({ mutateSessionControl: vi.fn() }))

vi.mock('../ipc', async () => ({
  api: (await import('@/test-utils/preload-api')).preloadApi({ mutateSessionControl }),
}))

const { requestSessionHandoff } = await import('../session-handoff')

const SESSION = SessionId('session-a')

function rejected(message?: string) {
  return {
    outcome: {
      operation: 'handoff',
      effect: 'rejected',
      sessionId: SESSION,
      code: 'workspace_submodule_refused',
      kind: 'conflict',
      ...(message === undefined ? {} : { message }),
    },
  }
}

/*
 * The composer's Workspace pick and the launch card's Work locally each built the same Session
 * Control handoff and read its refusal; they now share one request (#610 renderer budgets).
 */
describe('requestSessionHandoff', () => {
  beforeEach(() => mutateSessionControl.mockReset())

  it('sends one handoff, its request id also its idempotency key, and resolves null when it moved', async () => {
    mutateSessionControl.mockResolvedValueOnce({ outcome: { effect: 'session-handed-off' } })

    await expect(requestSessionHandoff(SESSION, { mode: 'local' })).resolves.toBeNull()

    const [request] = mutateSessionControl.mock.calls[0] ?? []
    expect(request).toMatchObject({
      contractVersion: SESSION_CONTROL_CONTRACT_VERSION,
      command: { operation: 'handoff', sessionId: SESSION, workspace: { mode: 'local' } },
    })
    expect(request.idempotencyKey).toBe(request.requestId)
  })

  it.each([
    ['the sentence the Host wrote', 'Commit lib/deep first.', 'Commit lib/deep first.'],
    [
      'its code when it wrote none',
      undefined,
      'The Session Host refused it (workspace_submodule_refused).',
    ],
  ])('resolves a refusal with %s', async (_name, message, sentence) => {
    mutateSessionControl.mockResolvedValueOnce(rejected(message))

    await expect(requestSessionHandoff(SESSION, { mode: 'new-worktree' })).resolves.toBe(sentence)
  })
})
