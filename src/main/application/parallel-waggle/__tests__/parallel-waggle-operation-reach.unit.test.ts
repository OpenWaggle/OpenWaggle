/**
 * Who may run each Parallel Waggle operation on what (ADR 0106): the capabilities of the operation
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
  PERSON,
  profileCaller,
  runOperation,
  summary,
} from './parallel-waggle-operations.test-support'
import {
  APP,
  catalogWide,
  groupIn,
  LAUNCH,
  MODELS,
  OTHER,
  SOURCE,
} from './parallel-waggle-operation-reach.test-support'

const fromSession = {
  operation: 'run',
  fromSession: SOURCE,
  models: MODELS,
} as const satisfies ParallelWaggleOperationCommand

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

  it('refuses a caller scoped to single Sessions, which may read the source but start nothing in its project', async () => {
    const calls = new Calls()
    calls.sessions.set(SOURCE, APP)
    const bySession = {
      callerId: 'profile:ci',
      profileAuthority: {
        profileId: 'ci',
        profileName: 'ci',
        capabilities: [...LAUNCH, 'sessions:read'],
        scope: { sessionIds: [SOURCE] },
        authorizationCeiling: 'yolo',
      },
    } as const satisfies LocalSessionCallerIdentity
    const response = await runOperation(calls, fromSession, bySession)
    expect(response.outcome).toMatchObject({ code: 'target_scope_denied', kind: 'authorization' })
    expect(calls.asked).toEqual([])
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

describe('a key an earlier group already holds', () => {
  const run = {
    operation: 'run',
    prompt: 'Fix the bug',
    projectPath: APP,
    models: MODELS,
    idempotencyKey: 'key-1',
  } as const satisfies ParallelWaggleOperationCommand

  it.each([
    ['run', run],
    ['run --from-session', { ...fromSession, idempotencyKey: 'key-1' }],
  ] as const)(
    'refuses a %s whose earlier group the caller does not reach, before the service replays it',
    async (_name, command) => {
      // The earlier group has a member in another project the caller's scope does not name.
      const calls = groupIn(APP, OTHER)
      calls.sessions.set(SOURCE, APP)
      calls.groupsByKey.set('key-1', summary())
      const response = await runOperation(
        calls,
        command,
        profileCaller([...LAUNCH, 'sessions:read'], [APP]),
      )
      expect(response.outcome).toMatchObject({
        effect: 'rejected',
        code: 'target_scope_denied',
        kind: 'authorization',
      })
      // The service replays a command that finds its group (it sends again what was left unsent).
      expect(calls.created).toEqual([])
      expect(calls.asked).toEqual([])
    },
  )

  it('replays a key whose earlier group the caller reaches', async () => {
    const calls = groupIn(APP)
    calls.groupsByKey.set('key-1', summary())
    const response = await runOperation(calls, run, profileCaller(LAUNCH))
    expect(response.outcome.effect).toBe('started')
    expect(calls.created).toHaveLength(1)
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

describe('fuse', () => {
  const fuse = { operation: 'fuse', groupId: GROUP_ID, model: MODEL_A } as const

  it('refuses a caller scoped to the members’ Session ids, which reaches no project to make the Fusion in', async () => {
    const calls = groupIn(APP)
    const byMembers = {
      callerId: 'profile:ci',
      profileAuthority: {
        profileId: 'ci',
        profileName: 'ci',
        capabilities: LAUNCH,
        scope: { sessionIds: ['session-0', 'session-1'] },
        authorizationCeiling: 'yolo',
      },
    } as const satisfies LocalSessionCallerIdentity
    const response = await runOperation(calls, fuse, byMembers)
    expect(response.outcome).toMatchObject({ code: 'target_scope_denied', kind: 'authorization' })
    expect(calls.fused).toEqual([])
    await runOperation(calls, fuse, profileCaller(LAUNCH))
    expect(calls.fused).toHaveLength(1)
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
