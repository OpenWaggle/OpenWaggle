/**
 * Who may run each Parallel Waggle operation on what (ADR 0105): the capabilities of the operation
 * on every Session it reaches, the scope of the project or source it starts from, a group of which
 * only some members are in reach (refused whole), `list` filtering, callers whose reach is derived
 * from a Hive's grants, and the Authorization ceiling the group service is told to hold to.
 */
import { SessionId } from '@shared/types/brand'
import type { LocalSessionCallerIdentity } from '@shared/types/local-session-profile'
import type { ParallelWaggleOperationCommand } from '@shared/types/parallel-waggle-operations'
import type { SessionCapability } from '@shared/types/session-capability'
import { describe, expect, it } from 'vitest'
import {
  Calls,
  GROUP_ID,
  MODEL_A,
  MODEL_B,
  PERSON,
  profileCaller,
  runOperation,
  summary,
} from './parallel-waggle-operations.test-support'

const APP = '/projects/app'
const OTHER = '/projects/other'
const SOURCE = SessionId('source-1')
const MODELS = [{ model: MODEL_A }, { model: MODEL_B }] as const
const LAUNCH = ['sessions:create', 'sessions:start'] as const satisfies readonly SessionCapability[]

/** A world where the group's two members work in `first` and `second`. */
function groupIn(first: string, second = first) {
  const calls = new Calls()
  calls.sessions.set('session-0', first)
  calls.sessions.set('session-1', second)
  return calls
}

const fromSession = {
  operation: 'run',
  fromSession: SOURCE,
  models: MODELS,
} as const satisfies ParallelWaggleOperationCommand

/** A caller reaching every project, as a catalog-wide profile or Queen would. */
function catalogWide(
  capabilities: readonly SessionCapability[],
  callerId = 'profile:ci',
  authorizationCeiling: 'yolo' | 'ask-for-approval' = 'yolo',
) {
  return {
    callerId,
    profileAuthority: {
      profileId: 'ci',
      profileName: 'ci',
      capabilities,
      scope: { all: true },
      authorizationCeiling,
    },
  } as const satisfies LocalSessionCallerIdentity
}

describe('run --from-session', () => {
  it('refuses a source Session outside the caller’s scope, and asks nothing', async () => {
    const calls = new Calls()
    calls.sessions.set(SOURCE, OTHER)
    const response = await runOperation(
      calls,
      fromSession,
      profileCaller([...LAUNCH, 'sessions:read']),
    )
    expect(response.outcome).toMatchObject({ code: 'target_scope_denied', kind: 'authorization' })
    expect(calls.asked).toEqual([])
  })

  it('needs sessions:read on the source, on top of launching', async () => {
    const calls = new Calls()
    calls.sessions.set(SOURCE, APP)
    const response = await runOperation(calls, fromSession, profileCaller(LAUNCH))
    expect(response.outcome).toMatchObject({ code: 'capability_denied' })
    expect(calls.asked).toEqual([])
  })

  it('asks about a source inside the caller’s scope', async () => {
    const calls = groupIn(APP)
    calls.sessions.set(SOURCE, APP)
    const response = await runOperation(
      calls,
      fromSession,
      profileCaller([...LAUNCH, 'sessions:read']),
    )
    expect(response.outcome.effect).toBe('started')
    expect(calls.asked).toHaveLength(1)
  })

  it('makes a Chat group for the person only, never for a profile or a Session agent', async () => {
    const chatCalls = () => {
      const calls = new Calls()
      // A Chat has no project: its Session resolves with none.
      calls.sessions.set(SOURCE, undefined)
      calls.sessions.set('session-0', undefined)
      calls.sessions.set('session-1', undefined)
      return calls
    }
    const capabilities = [...LAUNCH, 'sessions:read'] as const
    const person = chatCalls()
    expect((await runOperation(person, fromSession, PERSON)).outcome.effect).toBe('started')
    // A scheduled task acting for the person, held to limits that reach every project, may too.
    const schedule = chatCalls()
    expect(
      (await runOperation(schedule, fromSession, catalogWide(capabilities, 'local-user:schedule')))
        .outcome.effect,
    ).toBe('started')
    for (const callerId of ['profile:ci', 'session-agent:agent:run']) {
      const calls = chatCalls()
      const response = await runOperation(calls, fromSession, catalogWide(capabilities, callerId))
      expect(response.outcome).toMatchObject({
        effect: 'rejected',
        code: 'target_scope_denied',
        message: 'Only the person starts a group of Chats.',
      })
      expect(calls.asked).toEqual([])
    }
  })
})

describe('a group of which only some members are in the caller’s reach', () => {
  const READ = ['sessions:read'] as const
  const COMMANDS: readonly (readonly [
    string,
    ParallelWaggleOperationCommand,
    readonly SessionCapability[],
  ])[] = [
    ['wait', { operation: 'wait', groupId: GROUP_ID, timeoutMs: 0 }, READ],
    ['read', { operation: 'read', groupId: GROUP_ID }, READ],
    ['fuse', { operation: 'fuse', groupId: GROUP_ID, model: MODEL_A }, LAUNCH],
    [
      'keep',
      { operation: 'keep', groupId: GROUP_ID, sessionId: SessionId('session-0') },
      ['sessions:organize'],
    ],
    ['archive', { operation: 'archive', groupId: GROUP_ID }, ['sessions:organize']],
    ['rename', { operation: 'rename', groupId: GROUP_ID, title: 'New' }, ['sessions:organize']],
  ]

  it.each(COMMANDS)('refuses %s whole, and changes nothing', async (_name, command, needs) => {
    const calls = groupIn(APP, OTHER)
    const response = await runOperation(calls, command, profileCaller(needs))
    expect(response.outcome).toMatchObject({ effect: 'rejected', code: 'target_scope_denied' })
    expect([calls.fused, calls.kept, calls.archived, calls.renamed, calls.retried]).toEqual([
      [],
      [],
      [],
      [],
      [],
    ])
    expect(calls.inspected).toBe(0)
  })

  it.each(COMMANDS)(
    'allows %s when the caller reaches every member',
    async (_name, command, needs) => {
      const calls = groupIn(APP)
      calls.inspections = [
        {
          group: summary(),
          settled: true,
        },
      ]
      const response = await runOperation(calls, command, profileCaller(needs))
      expect(response.outcome.effect).not.toBe('rejected')
    },
  )

  it('asks for each operation’s own capability, not only reach', async () => {
    for (const [, command, needs] of COMMANDS) {
      const calls = groupIn(APP)
      const response = await runOperation(calls, command, profileCaller(['sessions:discover']))
      expect(needs.length).toBeGreaterThan(0)
      expect(response.outcome).toMatchObject({ effect: 'rejected', code: 'capability_denied' })
    }
  })

  it('lists only the groups every member of which the caller reaches', async () => {
    const reach = ['sessions:discover'] as const
    const partial = await runOperation(
      groupIn(APP, OTHER),
      { operation: 'list' },
      profileCaller(reach),
    )
    expect(partial.outcome).toEqual({ effect: 'listed', groups: [] })
    const whole = await runOperation(groupIn(APP), { operation: 'list' }, profileCaller(reach))
    expect(whole.outcome).toMatchObject({ effect: 'listed', groups: [{ id: GROUP_ID }] })
    const unscoped = await runOperation(groupIn(APP, OTHER), { operation: 'list' }, PERSON)
    expect(unscoped.outcome).toMatchObject({ effect: 'listed', groups: [{ id: GROUP_ID }] })
  })
})

describe('retry', () => {
  const retry = { operation: 'retry', sessionId: SessionId('session-0') } as const

  it('checks the Attempt’s own Session: its capability and its project', async () => {
    const outside = groupIn(OTHER)
    expect(
      (await runOperation(outside, retry, profileCaller(['sessions:message']))).outcome,
    ).toMatchObject({ code: 'target_scope_denied' })
    const missing = groupIn(APP)
    expect(
      (await runOperation(missing, retry, profileCaller(['sessions:read']))).outcome,
    ).toMatchObject({
      code: 'capability_denied',
    })
    expect(outside.retried).toEqual([])
    expect(missing.retried).toEqual([])
    const allowed = groupIn(APP)
    await runOperation(allowed, retry, profileCaller(['sessions:message']))
    expect(allowed.retried).toEqual([{ sessionId: 'session-0' }])
  })
})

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

describe('the ceiling the group service is told to hold to', () => {
  const run = {
    operation: 'run',
    prompt: 'Fix the bug',
    projectPath: APP,
    models: MODELS,
  } as const satisfies ParallelWaggleOperationCommand

  it('passes an ask-for-approval caller’s ceiling on to every command that starts Sessions', async () => {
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
      { operation: 'create', caller: { authorizationCeiling: 'ask-for-approval' } },
      { operation: 'ask', caller: { authorizationCeiling: 'ask-for-approval' } },
      { operation: 'fuse', caller: { authorizationCeiling: 'ask-for-approval' } },
      { operation: 'retry', caller: { authorizationCeiling: 'ask-for-approval' } },
    ])
  })

  it('holds a yolo caller and the person to nothing', async () => {
    const calls = groupIn(APP)
    await runOperation(calls, run, profileCaller(LAUNCH))
    await runOperation(calls, run, PERSON)
    expect(calls.commandCallers).toEqual([
      { operation: 'create', caller: {} },
      { operation: 'create', caller: {} },
    ])
  })

  it('takes the ceiling of a Session agent as its profile authority carries it', async () => {
    const calls = groupIn(APP)
    const agent: LocalSessionCallerIdentity = {
      ...catalogWide(LAUNCH, 'session-agent:agent:run', 'ask-for-approval'),
    }
    await runOperation(calls, run, agent)
    expect(calls.commandCallers[0]?.caller).toEqual({ authorizationCeiling: 'ask-for-approval' })
  })
})
