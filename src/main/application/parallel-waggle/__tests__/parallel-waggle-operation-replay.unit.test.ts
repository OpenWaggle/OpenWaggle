/**
 * A key the Host has seen answers with the earlier group. The request's own project or source says
 * nothing about that group, so `run` checks every member of the answer against the caller's reach.
 */
import { describe, expect, it } from 'vitest'
import {
  Calls,
  MODEL_A,
  MODEL_B,
  profileCaller,
  runOperation,
} from './parallel-waggle-operations.test-support'

const CAPABILITIES = ['sessions:create', 'sessions:start'] as const
const MODELS = [{ model: MODEL_A }, { model: MODEL_B }] as const

describe('Parallel Waggle run on a key an earlier group holds', () => {
  it('refuses a caller that does not reach the earlier group, and returns nothing of it', async () => {
    const calls = new Calls()
    // The earlier group's members work in /projects/app; this caller reaches /projects/other only.
    for (const index of [0, 1]) calls.sessions.set(`session-${String(index)}`, '/projects/app')
    const response = await runOperation(
      calls,
      {
        operation: 'run',
        prompt: 'Fix the bug',
        projectPath: '/projects/other',
        models: MODELS,
        idempotencyKey: 'chosen-by-the-caller',
      },
      profileCaller(CAPABILITIES, ['/projects/other']),
    )
    expect(response.outcome).toMatchObject({
      effect: 'rejected',
      code: 'target_scope_denied',
      kind: 'authorization',
    })
    expect(JSON.stringify(response.outcome)).not.toContain('Fix the bug in the login form')
  })

  it('answers a caller that reaches every member of the earlier group with it', async () => {
    const calls = new Calls()
    for (const index of [0, 1]) calls.sessions.set(`session-${String(index)}`, '/projects/app')
    const response = await runOperation(
      calls,
      {
        operation: 'run',
        prompt: 'Fix the bug',
        projectPath: '/projects/app',
        models: MODELS,
        idempotencyKey: 'chosen-by-the-caller',
      },
      profileCaller(CAPABILITIES),
    )
    expect(response.outcome.effect).toBe('started')
  })
})
