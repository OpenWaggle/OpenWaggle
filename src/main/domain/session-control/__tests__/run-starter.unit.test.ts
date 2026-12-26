import { describe, expect, it } from 'vitest'
import { runStarterOf, runStopperCallerOf } from '../root-session-project-reach'

describe('runStarterOf', () => {
  // #667: a parent read a Worker's Run the person started as nothing at all.
  it.each([
    {
      callerId: null,
      authorCallerId: null,
      expected: { kind: 'user', callerId: 'gui:local-user' },
    },
    { callerId: 'gui:local-user', authorCallerId: null, expected: { kind: 'user' } },
    { callerId: 'local-user:machine', authorCallerId: null, expected: { kind: 'user' } },
    {
      callerId: 'session-agent:queen:run-1',
      authorCallerId: null,
      expected: { kind: 'session-agent', sessionId: 'queen' },
    },
    { callerId: 'profile:ci', authorCallerId: null, expected: { kind: 'client' } },
    { callerId: 'transient-mcp:abc', authorCallerId: null, expected: { kind: 'client' } },
    { callerId: 'host:something', authorCallerId: null, expected: { kind: 'other' } },
    // The person adopted an agent's queued Follow-up: the agent wrote the work.
    {
      callerId: 'gui:local-user',
      authorCallerId: 'session-agent:queen:run-1',
      expected: { kind: 'session-agent', callerId: 'session-agent:queen:run-1' },
    },
  ])('names $expected.kind for caller $callerId', ({ callerId, authorCallerId, expected }) => {
    expect(runStarterOf({ callerId, authorCallerId, hiveWake: false })).toMatchObject(expected)
  })

  it('marks a Hive wake', () => {
    expect(
      runStarterOf({ callerId: 'gui:local-user', authorCallerId: null, hiveWake: true }),
    ).toEqual({ kind: 'user', callerId: 'gui:local-user', hiveWake: true })
  })
})

describe('runStopperCallerOf', () => {
  it.each([
    { callerId: 'gui:local-user', expected: { kind: 'user' } },
    { callerId: 'local-user:machine', expected: { kind: 'user' } },
    { callerId: 'local-user:app-update', expected: { kind: 'app-update' } },
    { callerId: 'local-user:host-restart', expected: { kind: 'host-restart' } },
    {
      callerId: 'session-agent:queen:run-1',
      expected: { kind: 'session-agent', sessionId: 'queen' },
    },
    { callerId: 'profile:ci', expected: { kind: 'profile', profileId: 'ci' } },
    { callerId: 'transient-mcp:abc', expected: { kind: 'mcp-client' } },
    { callerId: 'unknown', expected: undefined },
  ])('reads $callerId', ({ callerId, expected }) => {
    expect(runStopperCallerOf(callerId)).toEqual(expected)
  })
})
