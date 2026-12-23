/**
 * The prompt and the start of each member's reply are content, which `sessions:read` shows in
 * Session Control. A `list` needs only `sessions:discover`, and a mutation only what it changes, so
 * their group summaries carry that content only for a caller that holds `sessions:read` for every
 * member of the group.
 */
import { SessionId } from '@shared/types/brand'
import type { ParallelWaggleOperationCommand } from '@shared/types/parallel-waggle-operations'
import type { SessionCapability } from '@shared/types/session-capability'
import { describe, expect, it } from 'vitest'
import {
  Calls,
  GROUP_ID,
  MODEL_A,
  profileCaller,
  runOperation,
} from './parallel-waggle-operations.test-support'

const PROJECT = '/projects/app'

function knownSessions() {
  const calls = new Calls()
  for (const index of [0, 1]) calls.sessions.set(`session-${String(index)}`, PROJECT)
  return calls
}

const HIDDEN = {
  promptExcerpt: '',
  members: [
    expect.objectContaining({ replyExcerpt: null }),
    expect.objectContaining({ replyExcerpt: null }),
  ],
}

function groupOf(outcome: Awaited<ReturnType<typeof runOperation>>['outcome']) {
  if (!('group' in outcome) || outcome.group === null) {
    throw new Error(`No group in ${outcome.effect}`)
  }
  return outcome.group
}

const MUTATIONS: readonly (readonly [
  string,
  ParallelWaggleOperationCommand,
  readonly SessionCapability[],
])[] = [
  ['rename', { operation: 'rename', groupId: GROUP_ID, title: 'Better' }, ['sessions:organize']],
  ['retry', { operation: 'retry', sessionId: SessionId('session-0') }, ['sessions:message']],
  [
    'fuse',
    { operation: 'fuse', groupId: GROUP_ID, model: MODEL_A },
    ['sessions:create', 'sessions:start'],
  ],
  [
    'run',
    {
      operation: 'run',
      prompt: 'Go',
      projectPath: PROJECT,
      models: [{ model: MODEL_A }, { model: MODEL_A }],
    },
    ['sessions:create', 'sessions:start'],
  ],
]

describe('Parallel Waggle operations and content only sessions:read shows', () => {
  it('lists the groups to a discover-only caller without their prompt or replies', async () => {
    const response = await runOperation(
      knownSessions(),
      { operation: 'list' },
      profileCaller(['sessions:discover']),
    )
    if (response.outcome.effect !== 'listed') throw new Error(response.outcome.effect)
    const [group] = response.outcome.groups
    expect(group).toMatchObject({ id: GROUP_ID, title: 'Fix the bug', ...HIDDEN })
    expect(group).not.toHaveProperty('promptText')
    expect(group).not.toHaveProperty('variants')
  })

  it('lists them with their content to a caller that can read, and to the person', async () => {
    const reader = await runOperation(
      knownSessions(),
      { operation: 'list' },
      profileCaller(['sessions:discover', 'sessions:read']),
    )
    const person = await runOperation(knownSessions(), { operation: 'list' })
    for (const response of [reader, person]) {
      if (response.outcome.effect !== 'listed') throw new Error(response.outcome.effect)
      expect(response.outcome.groups[0]).toMatchObject({
        promptExcerpt: 'Fix the bug',
        promptText: 'Fix the bug in the login form',
      })
      expect(response.outcome.groups[0]?.members[0]?.replyExcerpt).toBe('Done.')
    }
  })

  it.each(MUTATIONS)(
    'answers %s without the content to a caller that cannot read, with it to one that can',
    async (_name, command, capabilities) => {
      const without = await runOperation(knownSessions(), command, profileCaller(capabilities))
      expect(groupOf(without.outcome)).toMatchObject(HIDDEN)
      expect(groupOf(without.outcome)).not.toHaveProperty('promptText')
      const withRead = await runOperation(
        knownSessions(),
        command,
        profileCaller([...capabilities, 'sessions:read'] satisfies SessionCapability[]),
      )
      expect(groupOf(withRead.outcome)).toMatchObject({
        promptText: 'Fix the bug in the login form',
      })
      expect(groupOf(withRead.outcome).members[0]?.replyExcerpt).toBe('Done.')
    },
  )
})
