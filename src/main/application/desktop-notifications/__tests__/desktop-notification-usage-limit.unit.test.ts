import type { SessionHostEventPayload } from '@shared/types/session-host-event'
import { fromPartial } from '@total-typescript/shoehorn'
import { describe, expect, it } from 'vitest'
import { session, setup, shownKinds } from './desktop-notification-observer.test-harness'

function paused(sessionId: string, interactionId: string, provider = 'openai-codex') {
  return fromPartial<SessionHostEventPayload>({
    kind: 'session-transport',
    sessionId,
    event: {
      type: 'agent_interaction_request',
      interaction: {
        kind: 'confirm',
        interactionId,
        sessionId,
        runId: `run-${sessionId}`,
        createdAt: Number(interactionId.replace(/\D/g, '')),
        title: 'ChatGPT limit reached',
        message: 'Try again in ~33 min.',
        purpose: 'user-input',
        respondents: 'person',
        usageLimit: {
          limit: 'usage-limit-reached',
          provider,
          providerName: provider === 'openai-codex' ? 'ChatGPT' : provider,
          model: `${provider}/model`,
          choices: [],
        },
      },
    },
  })
}

function answered(sessionId: string, interactionId: string) {
  return fromPartial<SessionHostEventPayload>({
    kind: 'session-transport',
    sessionId,
    event: { type: 'agent_interaction_resolved', runId: `run-${sessionId}`, interactionId },
  })
}

const SESSIONS = {
  root: session('root'),
  second: session('second'),
  worker: session('worker', { parentSessionId: 'root', parentTitle: 'Title root' }),
}

describe('the usage-limit notice (ADR 0092)', () => {
  it('groups every Session one provider’s limit paused under one notification', async () => {
    const { emit, ledger, published } = setup({ sessions: SESSIONS })
    await emit(paused('root', 'i1'))
    await emit(paused('second', 'i2'))
    await emit(paused('worker', 'i3'))

    expect(ledger.list()).toEqual([
      expect.objectContaining({
        id: 'usage-limit:openai-codex',
        category: 'needs-you',
        reason: 'usage-limit',
        title: 'ChatGPT limit reached',
        body: '3 Sessions waiting',
        // A click opens the Session that waited first.
        target: { kind: 'usage-limit', provider: 'openai-codex', sessionId: 'root' },
      }),
    ])
    // No Session gets a notification of its own.
    expect(shownKinds(published)).toEqual([
      'shown:usage-limit',
      'shown:usage-limit',
      'shown:usage-limit',
    ])

    await emit(answered('root', 'i1'))
    expect(ledger.list()[0]).toMatchObject({
      body: '2 Sessions waiting',
      target: { sessionId: 'second' },
    })
    await emit(answered('second', 'i2'))
    await emit(answered('worker', 'i3'))
    expect(ledger.list()).toEqual([])
    expect(published.at(-1)?.kind).toBe('desktop-notification-withdrawn')
  })

  it('keeps one notice per provider and updates it without a sound when the Host shows it', async () => {
    const { emit, ledger, hostShown, fixture } = setup({ sessions: SESSIONS })
    fixture.desktopConnected = false
    await emit(paused('root', 'i1'))
    await emit(paused('second', 'i2', 'anthropic'))
    await emit(paused('worker', 'i3'))

    expect(ledger.list().map((notification) => notification.id)).toEqual([
      'usage-limit:anthropic',
      'usage-limit:openai-codex',
    ])
    expect(hostShown.map((shown) => shown.sound)).toEqual(['system', 'system', 'none'])
  })
})
