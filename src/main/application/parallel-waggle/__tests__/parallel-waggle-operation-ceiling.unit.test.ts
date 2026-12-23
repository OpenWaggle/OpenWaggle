/**
 * Callers whose reach comes from a Hive's derived grants, and the Authorization ceiling the group
 * service is told to hold every nested Session to (ADR 0106).
 */
import { SessionId } from '@shared/types/brand'
import type { LocalSessionCallerIdentity } from '@shared/types/local-session-profile'
import type { ParallelWaggleOperationCommand } from '@shared/types/parallel-waggle-operations'
import type { SessionCapability } from '@shared/types/session-capability'
import { describe, expect, it } from 'vitest'
import {
  GROUP_ID,
  MODEL_A,
  PERSON,
  profileCaller,
  runOperation,
} from './parallel-waggle-operations.test-support'
import {
  APP,
  catalogWide,
  groupIn,
  LAUNCH,
  MODELS,
  SOURCE,
} from './parallel-waggle-operation-reach.test-support'

const fromSession = {
  operation: 'run',
  fromSession: SOURCE,
  models: MODELS,
} as const satisfies ParallelWaggleOperationCommand

describe('a caller whose reach is derived from a Hive’s grants', () => {
  function derived(sessionIds: readonly string[], capabilities: readonly SessionCapability[]) {
    return {
      callerId: 'session-agent:queen:run',
      profileAuthority: {
        profileId: 'session-agent:queen',
        profileName: 'session-agent:queen',
        capabilities: ['sessions:discover'],
        scope: {},
        authorizationCeiling: 'yolo',
      },
      derivedSessionAuthorities: sessionIds.map((sessionId) => ({
        sessionId,
        capabilities,
        authorizationCeiling: 'yolo' as const,
      })),
    } satisfies LocalSessionCallerIdentity
  }

  it('reads a group when it holds the grant on every member, not when it lacks one', async () => {
    const every = await runOperation(
      groupIn(APP),
      { operation: 'archive', groupId: GROUP_ID },
      derived(['session-0', 'session-1'], ['sessions:organize']),
    )
    expect(every.outcome.effect).not.toBe('rejected')
    const calls = groupIn(APP)
    const some = await runOperation(
      calls,
      { operation: 'archive', groupId: GROUP_ID },
      derived(['session-0'], ['sessions:organize']),
    )
    // The member it holds no grant on has only the caller's own capabilities to go on.
    expect(some.outcome).toMatchObject({ effect: 'rejected', code: 'capability_denied' })
    expect(calls.archived).toEqual([])
  })

  it('does not widen a grant to launching: a derived grant of read cannot fuse', async () => {
    const calls = groupIn(APP)
    const response = await runOperation(
      calls,
      { operation: 'fuse', groupId: GROUP_ID, model: MODEL_A },
      derived(['session-0', 'session-1'], ['sessions:read']),
    )
    expect(response.outcome).toMatchObject({ effect: 'rejected', code: 'capability_denied' })
    expect(calls.fused).toEqual([])
  })
})

const ASKING = {
  authorizationCeiling: 'ask-for-approval',
  authority: {
    capabilities: [...LAUNCH, 'sessions:read', 'sessions:message'],
    scope: { projectPaths: [APP] },
  },
} as const

describe('the ceiling, capabilities and scope the group service is told to hold to', () => {
  const run = {
    operation: 'run',
    prompt: 'Fix the bug',
    projectPath: APP,
    models: MODELS,
  } as const satisfies ParallelWaggleOperationCommand

  it('passes an ask-for-approval caller’s ceiling and authority on to every command that starts Sessions', async () => {
    const calls = groupIn(APP)
    calls.sessions.set(SOURCE, APP)
    const asking = profileCaller(
      [...LAUNCH, 'sessions:read', 'sessions:message'],
      [APP],
      'ask-for-approval',
    )
    await runOperation(calls, run, asking)
    await runOperation(calls, fromSession, asking)
    await runOperation(calls, { operation: 'fuse', groupId: GROUP_ID, model: MODEL_A }, asking)
    await runOperation(calls, { operation: 'retry', sessionId: SessionId('session-0') }, asking)
    expect(calls.commandCallers).toEqual([
      { operation: 'create', caller: ASKING },
      { operation: 'ask', caller: ASKING },
      { operation: 'fuse', caller: ASKING },
      { operation: 'retry', caller: ASKING },
    ])
  })

  it('passes a scoped yolo caller’s capabilities and scope on, as it passes its ceiling', async () => {
    const calls = groupIn(APP)
    await runOperation(calls, run, profileCaller(LAUNCH))
    expect(calls.commandCallers).toEqual([
      {
        operation: 'create',
        caller: {
          authorizationCeiling: 'yolo',
          authority: { capabilities: LAUNCH, scope: { projectPaths: [APP] } },
        },
      },
    ])
  })

  it('holds the person to nothing', async () => {
    const calls = groupIn(APP)
    await runOperation(calls, run, PERSON)
    expect(calls.commandCallers).toEqual([{ operation: 'create', caller: {} }])
  })

  it('takes the ceiling of a Session agent as its profile authority carries it', async () => {
    const calls = groupIn(APP)
    const agent: LocalSessionCallerIdentity = {
      ...catalogWide(LAUNCH, 'session-agent:agent:run', 'ask-for-approval'),
    }
    await runOperation(calls, run, agent)
    expect(calls.commandCallers[0]?.caller).toMatchObject({
      authorizationCeiling: 'ask-for-approval',
      authority: { capabilities: LAUNCH, scope: { all: true } },
    })
  })
})
