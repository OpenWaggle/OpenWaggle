import { describe, expect, it } from 'vitest'
import {
  Calls,
  GROUP_ID,
  MODEL_A,
  MODEL_B,
  profileCaller,
  runOperation,
} from './parallel-waggle-operations.test-support'

const PROJECT = '/projects/app'
const MODELS = [{ model: MODEL_A }, { model: MODEL_B }] as const

function run(calls: Calls, caller?: Parameters<typeof runOperation>[2]) {
  return runOperation(
    calls,
    { operation: 'run', prompt: 'Fix the bug', projectPath: PROJECT, models: MODELS },
    caller,
  )
}

describe('Parallel Waggle operation authorization', () => {
  it('lets the person run anywhere', async () => {
    const response = await run(new Calls())
    expect(response.outcome.effect).toBe('started')
  })

  it('refuses a caller without the capabilities of launching a Session', async () => {
    const calls = new Calls()
    const response = await run(calls, profileCaller(['sessions:create', 'sessions:read']))
    expect(response.outcome).toMatchObject({
      effect: 'rejected',
      code: 'capability_denied',
      kind: 'authorization',
    })
    expect(calls.created).toEqual([])
  })

  it('refuses a project outside the caller’s scope, and allows one inside it', async () => {
    const calls = new Calls()
    const capabilities = ['sessions:create', 'sessions:start'] as const
    // The Sessions the group made work in the project, as the Host's catalog says.
    for (const index of [0, 1]) calls.sessions.set(`session-${String(index)}`, PROJECT)
    const outside = await run(calls, profileCaller(capabilities, ['/projects/other']))
    expect(outside.outcome).toMatchObject({ code: 'target_scope_denied', kind: 'authorization' })
    const inside = await run(calls, profileCaller(capabilities))
    expect(inside.outcome.effect).toBe('started')
  })

  it('needs sessions:read to read a group', async () => {
    const calls = new Calls()
    for (const index of [0, 1]) calls.sessions.set(`session-${String(index)}`, PROJECT)
    const caller = profileCaller(['sessions:create', 'sessions:start'])
    const denied = await runOperation(calls, { operation: 'read', groupId: GROUP_ID }, caller)
    expect(denied.outcome).toMatchObject({ code: 'capability_denied' })
  })
})
