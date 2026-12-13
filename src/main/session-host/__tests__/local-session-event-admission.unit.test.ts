import { SupportedModelId } from '@shared/types/brand'
import type { SessionHostEventEnvelope } from '@shared/types/session-host-event'
import { describe, expect, it } from 'vitest'
import { createLocalSessionEventAdmissionFilter } from '../local-session-event-admission'

const TRANSPORT_EVENT: SessionHostEventEnvelope = {
  cursor: { hostInstanceId: 'host', sequence: 1 },
  timestamp: 1,
  payload: {
    kind: 'session-transport',
    sessionId: 'worker-session',
    event: { type: 'agent_start', runId: 'run-worker', timestamp: 1 },
  },
}

const WORKTREE_EVENT: SessionHostEventEnvelope = {
  cursor: { hostInstanceId: 'host', sequence: 2 },
  timestamp: 2,
  payload: {
    kind: 'session-worktree-launch',
    sessionId: 'worker-session',
    model: SupportedModelId('provider/model'),
    mode: 'classic',
    event: {
      type: 'progress',
      progress: { stage: 'checking-out-files', details: ['Checking out files'] },
    },
  },
}

const SIGN_IN_STATUS_EVENT: SessionHostEventEnvelope = {
  cursor: { hostInstanceId: 'host', sequence: 3 },
  timestamp: 3,
  payload: {
    kind: 'provider-sign-in-status',
    status: {
      type: 'awaiting-code',
      deviceCode: { userCode: 'ABCD-EFGH', verificationUri: 'https://example.com/device' },
    },
  },
}

describe('Local Session event admission', () => {
  // `openwaggle hive watch` with no ids printed sign-in links and device codes.
  it('sends sign-in status, open-URL requests and git progress to the desktop app only', () => {
    const desktop = createLocalSessionEventAdmissionFilter(() => ({ callerId: 'gui:local-user' }))
    const cli = createLocalSessionEventAdmissionFilter(() => ({ callerId: 'local-user:test' }))
    const discovery: SessionHostEventEnvelope = {
      ...SIGN_IN_STATUS_EVENT,
      payload: { kind: 'semantic-discovery-readiness-changed', readiness: { status: 'ready' } },
    }

    expect(desktop(SIGN_IN_STATUS_EVENT)).toBe(true)
    expect(cli(SIGN_IN_STATUS_EVENT)).toBe(false)
    expect(cli(discovery)).toBe(true)
    expect(
      createLocalSessionEventAdmissionFilter(
        () => ({ callerId: 'gui:local-user' }),
        ['session'],
      )(SIGN_IN_STATUS_EVENT),
    ).toBe(false)
  })

  it('filters worktree events from the previous protocol revision', () => {
    const caller = () => ({ callerId: 'local-user:test', eventAdmissionSessionIds: [] })

    expect(createLocalSessionEventAdmissionFilter(caller, undefined, 14)(WORKTREE_EVENT)).toBe(
      false,
    )
    expect(createLocalSessionEventAdmissionFilter(caller, undefined, 15)(WORKTREE_EVENT)).toBe(true)
  })
  it('intersects a requested Session filter before buffering authorized events', () => {
    const admit = createLocalSessionEventAdmissionFilter(
      () => ({
        callerId: 'local-user:test',
        eventAdmissionSessionIds: [],
      }),
      ['requested-session'],
    )

    expect(admit(TRANSPORT_EVENT)).toBe(false)
    expect(
      admit({
        ...TRANSPORT_EVENT,
        payload: {
          kind: 'session-transport',
          sessionId: 'requested-session',
          event: { type: 'agent_start', runId: 'run-requested', timestamp: 1 },
        },
      }),
    ).toBe(true)
    expect(
      admit({
        cursor: { hostInstanceId: 'host', sequence: 2 },
        timestamp: 2,
        payload: {
          kind: 'semantic-discovery-readiness-changed',
          readiness: { status: 'ready' },
        },
      }),
    ).toBe(false)
  })

  it('admits a Worker event when its derived authority grants the required capability', () => {
    const admit = createLocalSessionEventAdmissionFilter(() => ({
      callerId: 'profile:queen',
      profileAuthority: {
        profileId: 'queen',
        profileName: 'queen',
        capabilities: ['sessions:discover'],
        scope: { sessionIds: ['queen-session'] },
        authorizationCeiling: 'ask-for-approval',
      },
      eventAdmissionSessionIds: ['queen-session', 'worker-session'],
      derivedSessionAuthorities: [
        {
          sessionId: 'worker-session',
          capabilities: ['sessions:read'],
          authorizationCeiling: 'ask-for-approval',
        },
      ],
    }))

    expect(admit(TRANSPORT_EVENT)).toBe(true)
  })

  it('rejects the same event when neither base nor derived authority grants read access', () => {
    const admit = createLocalSessionEventAdmissionFilter(() => ({
      callerId: 'profile:queen',
      profileAuthority: {
        profileId: 'queen',
        profileName: 'queen',
        capabilities: ['sessions:discover'],
        scope: { sessionIds: ['worker-session'] },
        authorizationCeiling: 'ask-for-approval',
      },
      eventAdmissionSessionIds: ['worker-session'],
    }))

    expect(admit(TRANSPORT_EVENT)).toBe(false)
  })

  it('does not combine base read capability with a discovery-only derived target', () => {
    const admit = createLocalSessionEventAdmissionFilter(() => ({
      callerId: 'profile:queen',
      profileAuthority: {
        profileId: 'queen',
        profileName: 'queen',
        capabilities: ['sessions:read'],
        scope: { sessionIds: ['queen-session'] },
        authorizationCeiling: 'ask-for-approval',
      },
      eventAdmissionSessionIds: ['queen-session'],
      derivedSessionAuthorities: [
        {
          sessionId: 'worker-session',
          capabilities: ['sessions:discover'],
          authorizationCeiling: 'ask-for-approval',
        },
      ],
    }))

    expect(admit(TRANSPORT_EVENT)).toBe(false)
  })
})
