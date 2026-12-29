import { ParallelWaggleGroupId } from '@shared/types/brand'
import {
  DESKTOP_ONLY_SESSIONLESS_HOST_EVENT_KINDS,
  type SessionHostEventEnvelope,
} from '@shared/types/session-host-event'
import * as Effect from 'effect/Effect'
import { describe, expect, it } from 'vitest'
import { authorizeLocalSessionEvent } from '../local-session-event-authorization'

const DESKTOP_ONLY_EVENTS = [
  {
    kind: 'client-request',
    request: {
      requestId: 'request-1',
      kind: 'open-url',
      url: 'https://auth.example.com/sign-in',
      purpose: 'provider-sign-in',
      expiresAt: 1,
    },
  },
  { kind: 'provider-sign-in-status', status: { type: 'awaiting-code', authUrl: 'https://x.test' } },
  {
    kind: 'git-operation-progress',
    operationId: 'operation-1',
    workingPath: '/project',
    progress: { phase: 'push', label: 'Pushing', index: 1, total: 2 },
  },
  // ADR 0097: names a Memory provider's key.
  { kind: 'memory-providers-changed', change: 'notes-changed', providerKey: 'ext:acme/vault' },
  // #634: the absolute path of a worktree a Session deletion kept.
  {
    kind: 'session-deletion-kept-worktree',
    deletedSessionId: 'session-1',
    worktreePath: '/Users/me/.openwaggle/worktrees/project/workspace-1',
  },
  {
    kind: 'worktree-inventory-changed',
    revision: 1,
  },
  // ADR 0100: a group's summary names its project folder and quotes its replies.
  {
    kind: 'parallel-waggle-group-changed',
    event: { type: 'removed', groupId: ParallelWaggleGroupId('group-1'), reason: 'archived' },
  },
  // ADR 0108: names a request of a repository that may be private.
  {
    kind: 'change-requests-changed',
    key: 'github:github.com/acme/app#7',
    url: 'https://github.com/acme/app/pull/7',
    change: 'write',
  },
  // #702: names an issue of a repository that may be private.
  {
    kind: 'issues-changed',
    key: 'github:github.com/acme/app#42',
    url: 'https://github.com/acme/app/issues/42',
    change: 'write',
  },
  // ADR 0108 (#702 story 69): live clone progress for a repository being cloned from the desktop app.
  {
    kind: 'repository-clone-progress',
    progress: {
      operationId: 'clone-1',
      phase: 'receiving',
      percent: 42,
      message: 'Receiving objects: 42%',
    },
  },
] satisfies readonly SessionHostEventEnvelope['payload'][]

function envelope(payload: SessionHostEventEnvelope['payload']) {
  const value: SessionHostEventEnvelope = {
    cursor: { hostInstanceId: 'host', sequence: 1 },
    timestamp: 1,
    payload,
  }
  return value
}

describe('Desktop-only sessionless events (ADR 0079)', () => {
  // `openwaggle hive watch` with no ids printed sign-in links and device codes.
  it.each(DESKTOP_ONLY_EVENTS)('sends $kind to the desktop app only', async (payload) => {
    const event = envelope(payload)

    await expect(
      Effect.runPromise(authorizeLocalSessionEvent({ callerId: 'gui:local-user' }, event)),
    ).resolves.toBe(true)
    await expect(
      Effect.runPromise(authorizeLocalSessionEvent({ callerId: 'local-user:cli' }, event)),
    ).resolves.toBe(false)
  })

  it('covers every kind of the desktop-only list', () => {
    expect(DESKTOP_ONLY_EVENTS.map((payload) => payload.kind).toSorted()).toEqual(
      [...DESKTOP_ONLY_SESSIONLESS_HOST_EVENT_KINDS].toSorted(),
    )
  })

  it('still sends the other sessionless events to every caller without a profile', async () => {
    const event = envelope({
      kind: 'semantic-discovery-readiness-changed',
      readiness: { status: 'ready' },
    })

    await expect(
      Effect.runPromise(authorizeLocalSessionEvent({ callerId: 'local-user:cli' }, event)),
    ).resolves.toBe(true)
  })
})
