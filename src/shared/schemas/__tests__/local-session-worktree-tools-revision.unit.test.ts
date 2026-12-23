import {
  LOCAL_SESSION_CURRENT_REVISION,
  LOCAL_SESSION_WORKTREE_TOOLS_REVISION,
} from '@shared/types/local-session-protocol-revisions'
import type { LocalSessionCommandPayload } from '@shared/types/local-session-protocol'
import { describe, expect, it } from 'vitest'
import { requiredLocalSessionCommandRevision } from '../local-session-command-revision'

const list = {
  contract: 'session-query-v2',
  request: {
    contractVersion: 2,
    requestId: 'list',
    query: { operation: 'worktrees-list', projectPath: '/repo' },
  },
} as const satisfies LocalSessionCommandPayload

function control(
  command: Extract<
    LocalSessionCommandPayload,
    { contract: 'session-control-v2' }
  >['request']['command'],
) {
  return {
    contract: 'session-control-v2',
    request: { contractVersion: 2, requestId: 'control', idempotencyKey: 'key', command },
  } as const satisfies LocalSessionCommandPayload
}

describe('Session Host revision for the Hive worktree actions', () => {
  it('needs the worktree tools revision for the list, remove and recreate', () => {
    expect(LOCAL_SESSION_WORKTREE_TOOLS_REVISION).toBe(40)
    expect(LOCAL_SESSION_CURRENT_REVISION).toBeGreaterThanOrEqual(
      LOCAL_SESSION_WORKTREE_TOOLS_REVISION,
    )
    for (const payload of [
      list,
      control({ operation: 'worktree-remove', path: '/repo-worktrees/a', projectPath: '/repo' }),
      control({ operation: 'worktree-recreate', sessionId: 'session-1' }),
    ]) {
      expect(requiredLocalSessionCommandRevision(payload)).toBe(
        LOCAL_SESSION_WORKTREE_TOOLS_REVISION,
      )
    }
  })
})
