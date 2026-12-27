import type { SessionHostEventPayload } from '@shared/types/session-host-event'
import { fromPartial } from '@total-typescript/shoehorn'
import { describe, expect, it } from 'vitest'
import { session, setup, shownKinds } from './desktop-notification-observer.test-harness'

function paused(
  sessionId: string,
  interactionId: string,
  provider = 'openai-codex',
  resumesAt?: number,
) {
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
          ...(resumesAt === undefined ? {} : { resetsAt: resumesAt, resumesAt }),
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

  it('regroups Runs that tried again and were refused again in one notification (#735)', async () => {
    const { emit, ledger, hostShown, fixture } = setup({ sessions: SESSIONS })
    fixture.desktopConnected = false
    await emit(paused('root', 'i1'))
    await emit(paused('second', 'i2'))
    await emit(paused('worker', 'i3'))

    // Try again for all: each request goes, and each Run is refused again in its own time.
    await emit(answered('root', 'i1'))
    await emit(paused('root', 'i4'))
    await emit(answered('second', 'i2'))
    await emit(answered('worker', 'i3'))
    await emit(paused('worker', 'i6'))
    await emit(paused('second', 'i5'))

    expect(ledger.list()).toEqual([
      expect.objectContaining({
        id: 'usage-limit:openai-codex',
        body: '3 Sessions waiting',
        target: { kind: 'usage-limit', provider: 'openai-codex', sessionId: 'root' },
      }),
    ])
    // One sound, for the first pause; the regrouping updates the one notice silently.
    expect(hostShown.filter((shown) => shown.sound === 'system')).toHaveLength(1)
  })

  it('says when the Runs resume while the switch is on (#735)', async () => {
    const resumesAt = Date.now() + 60 * 60_000
    const { emit, ledger, fixture } = setup({ sessions: SESSIONS })
    await emit(paused('root', 'i1', 'openai-codex', resumesAt))
    expect(ledger.list()[0]?.body).toBe('1 Session waiting')

    fixture.resumeAtUsageLimitReset = true
    await emit(paused('second', 'i2', 'openai-codex', resumesAt))
    expect(ledger.list()[0]?.body).toMatch(/^2 Sessions waiting, resuming at /u)

    // Resets a few seconds apart are one time to the minute; a minute apart they are two.
    await emit(paused('worker', 'i5', 'openai-codex', resumesAt + 59_999))
    expect(ledger.list()[0]?.body).toMatch(/^3 Sessions waiting, resuming at /u)
    await emit(answered('worker', 'i5'))
    await emit(paused('worker', 'i6', 'openai-codex', resumesAt + 60_000))
    expect(ledger.list()[0]?.body).toBe('3 Sessions waiting')
    await emit(answered('worker', 'i6'))

    // One time for Runs that resume at different times would be wrong for some of them.
    await emit(paused('worker', 'i3', 'openai-codex', resumesAt + 2 * 60 * 60_000))
    expect(ledger.list()[0]?.body).toBe('3 Sessions waiting')
    await emit(answered('worker', 'i3'))
    expect(ledger.list()[0]?.body).toMatch(/^2 Sessions waiting, resuming at /u)

    // A Session that waits for the person (no resume time) takes the promise away.
    await emit(paused('worker', 'i4'))
    expect(ledger.list()[0]?.body).toBe('3 Sessions waiting')
  })
})
