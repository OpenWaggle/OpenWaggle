import type { SessionHostEventPayload } from '@shared/types/session-host-event'
import type { AgentTransportEvent } from '@shared/types/stream'
import { fromPartial } from '@total-typescript/shoehorn'
import { describe, expect, it } from 'vitest'
import { observesDesktopNotificationEvent } from '../desktop-notification-observer'

function transportEvent(
  kind: 'session-transport' | 'session-waggle-transport',
  event: Parameters<typeof fromPartial<AgentTransportEvent>>[0],
) {
  return fromPartial<SessionHostEventPayload>({ kind, sessionId: 's1', event })
}

describe('observesDesktopNotificationEvent (#692)', () => {
  const accepted: readonly (readonly [string, SessionHostEventPayload])[] = [
    ['session-state-changed', fromPartial({ kind: 'session-state-changed', sessionId: 's1' })],
    ['session-list-changed', fromPartial({ kind: 'session-list-changed', sessionId: 's1' })],
    ...(['session-transport', 'session-waggle-transport'] as const).flatMap((kind) => [
      [`${kind} agent_start`, transportEvent(kind, { type: 'agent_start' })] as const,
      [
        `${kind} text_end`,
        transportEvent(kind, {
          type: 'message_update',
          assistantMessageEvent: { type: 'text_end' },
        }),
      ] as const,
      [
        `${kind} assistant error`,
        transportEvent(kind, { type: 'message_end', role: 'assistant', errorMessage: 'boom' }),
      ] as const,
      [`${kind} request`, transportEvent(kind, { type: 'agent_interaction_request' })] as const,
      [`${kind} resolved`, transportEvent(kind, { type: 'agent_interaction_resolved' })] as const,
    ]),
  ]

  const rejected: readonly (readonly [string, SessionHostEventPayload])[] = [
    ...(['text_delta', 'toolcall_delta', 'thinking_delta'] as const).map(
      (type) =>
        [
          `transport ${type}`,
          transportEvent('session-transport', {
            type: 'message_update',
            assistantMessageEvent: { type },
          }),
        ] as const,
    ),
    [
      'transport assistant no error',
      transportEvent('session-transport', { type: 'message_end', role: 'assistant' }),
    ],
    [
      'transport user error',
      transportEvent('session-transport', {
        type: 'message_end',
        role: 'user',
        errorMessage: 'ignored',
      }),
    ],
    [
      'transport tool_execution_end',
      transportEvent('session-transport', { type: 'tool_execution_end' }),
    ],
    ['transport agent_end', transportEvent('session-transport', { type: 'agent_end' })],
    [
      'waggle text_delta',
      transportEvent('session-waggle-transport', {
        type: 'message_update',
        assistantMessageEvent: { type: 'text_delta' },
      }),
    ],
    [
      'waggle tool_execution_end',
      transportEvent('session-waggle-transport', { type: 'tool_execution_end' }),
    ],
    ...(
      [
        'session-worktree-launch',
        'session-waggle-turn',
        'desktop-notification-shown',
        'desktop-notification-withdrawn',
        'semantic-discovery-readiness-changed',
        'default-thinking-level-changed',
        'session-title-model-refused',
        'session-deletion-kept-worktree',
        'client-request',
        'provider-sign-in-status',
        'git-operation-progress',
        'worktree-inventory-changed',
        'memory-providers-changed',
        'session-export-changed',
      ] as const
    ).map((kind) => [kind, fromPartial<SessionHostEventPayload>({ kind })] as const),
  ]

  it.each(accepted)('accepts %s', (_label, payload) => {
    expect(observesDesktopNotificationEvent(payload)).toBe(true)
  })

  it.each(rejected)('rejects %s', (_label, payload) => {
    expect(observesDesktopNotificationEvent(payload)).toBe(false)
  })
})
