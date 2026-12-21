import { SessionId, WorkspaceId } from '@shared/types/brand'
import { describe, expect, it } from 'vitest'
import { deriveChildCapabilities } from '../session-lifecycle-execution-profile'

describe('deriveChildCapabilities', () => {
  // Regression: a Worker spawning a reviewer (sessionCapabilities: []) got capability_denied when
  // inspecting or steering its own child because deriveChildCapabilities intersected the parent's
  // management grant with the child's Agent-definition sessionCapabilities.
  it('keeps parent management grant independent of the child Agent definition capabilities', () => {
    const derived = deriveChildCapabilities({
      callerId: 'session-agent:worker-1:run-1',
      callerCapabilities: [
        'sessions:discover',
        'sessions:read',
        'sessions:steer',
        'sessions:spawn',
      ],
      identities: {
        sessionId: SessionId('reviewer-child'),
        workspaceId: WorkspaceId('reviewer-workspace'),
      },
      request: {
        contractVersion: 2,
        requestId: 'request-spawn-reviewer',
        idempotencyKey: 'spawn-reviewer',
        command: {
          operation: 'spawn',
          parentSessionId: 'worker-1',
          expectedParentRunId: 'run-1',
          workspace: { mode: 'share-parent' },
          delegation: {
            objective: 'Review the branch.',
            deliverables: [],
            acceptanceCriteria: [],
            dependencies: [],
            resourceReferences: [],
          },
        },
      },
    })

    expect(derived).toEqual([
      'sessions:discover',
      'sessions:read',
      'sessions:spawn',
      'sessions:steer',
    ])
  })
})
