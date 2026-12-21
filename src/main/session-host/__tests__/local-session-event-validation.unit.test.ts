import { describe, expect, it } from 'vitest'
import {
  decideSessionHostEvent,
  isSessionHostEventEnvelope,
} from '../local-session-event-validation'

function transportEnvelope(kind: 'session-transport' | 'session-waggle-transport', event: unknown) {
  return {
    cursor: { hostInstanceId: 'host-1', sequence: 1 },
    timestamp: 10,
    payload: {
      kind,
      sessionId: 'session-1',
      event,
      ...(kind === 'session-waggle-transport' ? { meta: { agentIndex: 0 } } : {}),
    },
  }
}

const userMessageStart = {
  type: 'message_start',
  messageId: 'live-user',
  role: 'user',
  userMessage: {
    parts: [{ type: 'text', text: 'Queued question' }],
    sessionNodeCreatedOrder: 4,
    durableTextSha256: 'a'.repeat(64),
  },
  timestamp: 1,
}

describe('Local Session transport event validation', () => {
  it.each(['session-transport', 'session-waggle-transport'] as const)(
    'accepts an incorporated user message on %s',
    (kind) => {
      expect(isSessionHostEventEnvelope(transportEnvelope(kind, userMessageStart))).toBe(true)
    },
  )

  it.each([
    ['model input', { ...userMessageStart.userMessage, parts: [{ type: 'image', data: 'x' }] }],
    ['a negative log order', { ...userMessageStart.userMessage, sessionNodeCreatedOrder: -1 }],
    ['an unknown field', { ...userMessageStart.userMessage, content: 'raw' }],
  ])('rejects a user message carrying %s', (_case, userMessage) => {
    expect(
      isSessionHostEventEnvelope(
        transportEnvelope('session-transport', { ...userMessageStart, userMessage }),
      ),
    ).toBe(false)
  })

  it('rejects user content on a message that is not a user message', () => {
    expect(
      isSessionHostEventEnvelope(
        transportEnvelope('session-transport', { ...userMessageStart, role: 'assistant' }),
      ),
    ).toBe(false)
  })

  it('accepts transport events without user content as before', () => {
    expect(
      isSessionHostEventEnvelope(
        transportEnvelope('session-transport', {
          type: 'message_start',
          messageId: 'assistant-1',
          role: 'assistant',
          timestamp: 1,
        }),
      ),
    ).toBe(true)
  })
})

/*
 * A failed subscription resubscribes after the same cursor and gets the same event again, so one
 * event this client cannot decode used to stop every Session's live events.
 */
describe('decideSessionHostEvent', () => {
  it('relays a valid event as it is', () => {
    const envelope = transportEnvelope('session-transport', userMessageStart)
    expect(decideSessionHostEvent(envelope)).toEqual({
      action: 'relay',
      envelope,
      droppedUserMessage: false,
    })
  })

  it.each(['session-transport', 'session-waggle-transport'] as const)(
    'relays a message start on %s without the user message it cannot decode',
    (kind) => {
      const userMessage = { ...userMessageStart.userMessage, content: 'raw' }
      const decision = decideSessionHostEvent(
        transportEnvelope(kind, { ...userMessageStart, userMessage }),
      )
      const { userMessage: _dropped, ...event } = userMessageStart
      expect(decision).toEqual({
        action: 'relay',
        envelope: transportEnvelope(kind, event),
        droppedUserMessage: true,
      })
    },
  )

  it('skips past an event it cannot decode', () => {
    const unknownKind = {
      cursor: { hostInstanceId: 'host-1', sequence: 7 },
      timestamp: 10,
      payload: { kind: 'session-from-a-later-host', sessionId: 'session-1' },
    }
    expect(decideSessionHostEvent(unknownKind)).toEqual({
      action: 'skip',
      cursor: { hostInstanceId: 'host-1', sequence: 7 },
    })
  })

  it.each([
    {
      name: 'a Waggle turn whose event is an array',
      fields: { kind: 'session-waggle-turn', event: [] },
    },
    {
      name: 'an export whose progress is an array',
      fields: { kind: 'session-export-changed', exportOperationId: 'e', status: 's', progress: [] },
    },
    {
      name: 'a transport event that is an array',
      fields: { kind: 'session-transport', event: [] },
    },
  ])('skips $name, as it did before the payload schema', ({ fields }) => {
    const envelope = {
      cursor: { hostInstanceId: 'host-1', sequence: 8 },
      timestamp: 10,
      payload: { sessionId: 'session-1', ...fields },
    }

    expect(decideSessionHostEvent(envelope)).toEqual({
      action: 'skip',
      cursor: { hostInstanceId: 'host-1', sequence: 8 },
    })
  })

  it('cannot skip an event that has no cursor', () => {
    expect(decideSessionHostEvent({ timestamp: 1, payload: {} })).toEqual({ action: 'invalid' })
    expect(decideSessionHostEvent('event')).toEqual({ action: 'invalid' })
  })
})

describe('Title model refusal event validation', () => {
  const refusal = {
    cursor: { hostInstanceId: 'host-1', sequence: 2 },
    timestamp: 10,
    payload: {
      kind: 'session-title-model-refused',
      model: 'amazon-bedrock/eu.anthropic.claude-haiku',
      reason: 'AccessDeniedException: Model access is denied',
      retryAt: 1_800_000,
    },
  }

  it('relays a well-formed refusal', () => {
    expect(decideSessionHostEvent(refusal)).toMatchObject({ action: 'relay' })
  })

  it('skips a refusal without its model', () => {
    const { model: _model, ...payload } = refusal.payload
    expect(decideSessionHostEvent({ ...refusal, payload })).toEqual({
      action: 'skip',
      cursor: refusal.cursor,
    })
  })
})

function sessionlessEnvelope(payload: object) {
  return { cursor: { hostInstanceId: 'host-1', sequence: 9 }, timestamp: 10, payload }
}

const OPEN_URL_REQUEST = {
  requestId: 'request-1',
  kind: 'open-url',
  url: 'https://auth.example.com/sign-in',
  purpose: 'mcp-sign-in',
  expiresAt: 1_000,
}

describe('machine work events (revision 35)', () => {
  it.each([
    ['client-request', { kind: 'client-request', request: OPEN_URL_REQUEST }],
    [
      'provider-sign-in-status',
      {
        kind: 'provider-sign-in-status',
        status: {
          type: 'awaiting-code',
          provider: 'openai',
          deviceCode: { userCode: 'ABCD', verificationUri: 'https://example.com/device' },
          prompt: { message: 'Paste the code', secret: true },
          authUrl: 'https://auth.example.com/sign-in',
          instructions: 'Open the link.',
        },
      },
    ],
    [
      'memory-providers-changed',
      { kind: 'memory-providers-changed', change: 'registered', providerKey: 'ext:acme/vault' },
    ],
    [
      'git-operation-progress',
      {
        kind: 'git-operation-progress',
        operationId: 'operation-1',
        workingPath: '/project',
        progress: { phase: 'push', label: 'Pushing', index: 2, total: 3 },
      },
    ],
    ['worktree-inventory-changed', { kind: 'worktree-inventory-changed', revision: 1 }],
  ])('relays a %s event', (_kind, payload) => {
    const envelope = sessionlessEnvelope(payload)
    expect(decideSessionHostEvent(envelope)).toEqual({
      action: 'relay',
      envelope,
      droppedUserMessage: false,
    })
  })

  it.each([
    [
      'a URL that is not https',
      { kind: 'client-request', request: { ...OPEN_URL_REQUEST, url: 'file:///etc/passwd' } },
    ],
    [
      'a Memory change the schema does not know',
      { kind: 'memory-providers-changed', change: 'exploded' },
    ],
    [
      'a status field the schema does not know',
      { kind: 'provider-sign-in-status', status: { type: 'success', account: 'me' } },
    ],
    [
      'a worktree inventory change with a non-numeric revision',
      { kind: 'worktree-inventory-changed', revision: 'one' },
    ],
  ])('skips an event with %s', (_case, payload) => {
    expect(decideSessionHostEvent(sessionlessEnvelope(payload))).toMatchObject({ action: 'skip' })
  })
})
