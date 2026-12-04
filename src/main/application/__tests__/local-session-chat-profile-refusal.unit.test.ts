import type { LocalSessionCommandPayload } from '@shared/types/local-session-protocol'
import * as Effect from 'effect/Effect'
import { describe, expect, it } from 'vitest'
import { canonicalizeNamedProfileProjectPayload } from '../local-session-command-dispatcher'

describe('a client profile and Chats', () => {
  it('refuses to create a Chat, which no project scope reaches (ADR 0075)', async () => {
    const caller = {
      callerId: 'profile:everything',
      profileAuthority: {
        profileId: 'everything',
        profileName: 'everything',
        capabilities: ['sessions:create'] as const,
        scope: { all: true as const },
        authorizationCeiling: 'yolo' as const,
      },
    }
    const payload: LocalSessionCommandPayload = {
      contract: 'session-lifecycle-v2',
      request: {
        contractVersion: 2,
        requestId: 'request-chat',
        idempotencyKey: 'create-chat',
        command: { operation: 'create', chat: { firstMessage: 'Hello' } },
      },
    }

    const exit = await Effect.runPromiseExit(
      canonicalizeNamedProfileProjectPayload(caller, payload),
    )

    expect(exit).toMatchObject({
      _tag: 'Failure',
      cause: { reasons: [{ error: { code: 'target_scope_denied' } }] },
    })
  })
})
