/**
 * Try again now and the automatic resume of a usage-limit pause (#735, ADR 0092 amendment).
 */
import { DEFAULT_SETTINGS } from '@shared/types/settings'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  registerAgentLoopInteractionDeadline,
  settleAgentLoopInteractionByHost,
} from '../agent-loop-interaction-broker'
import {
  CREDITS,
  FAILED_AT,
  MINUTE_MS,
  NO_RESET,
  RUN_ID,
  SESSION_ID,
  SETTINGS,
  USAGE_LIMIT,
  answer,
  failure,
  pauseWith,
  pausedCards,
  resetUsageLimitPauseFixtures,
  useSettings,
  waitForCard,
} from './usage-limit-pause.fixtures'

afterEach(() => {
  vi.useRealTimers()
  resetUsageLimitPauseFixtures()
})

const TRY_AGAIN = { kind: 'confirm', accepted: true, usageLimit: { choice: 'try-again' } } as const
const RESET_AT = FAILED_AT + 33 * MINUTE_MS

const RESUME_ON = { ...SETTINGS, resumeAtUsageLimitReset: true }

describe('Try again now (#735)', () => {
  it.each([
    ['a usage limit', USAGE_LIMIT],
    ['exhausted credits', CREDITS],
    ['a limit with no reset time', NO_RESET],
  ])('retries the step on the same model after %s, changing nothing', async (_name, message) => {
    const { pause, events, setModel, setThinkingLevel, sleeps } = await pauseWith()
    const decision = pause.decide(failure(message))
    const card = await waitForCard(events)

    expect(answer(card, TRY_AGAIN)).toMatchObject({ ok: true })

    await expect(decision).resolves.toEqual({ kind: 'retry' })
    expect(setModel).not.toHaveBeenCalled()
    expect(setThinkingLevel).not.toHaveBeenCalled()
    expect(sleeps).toEqual([])
  })

  it('is refused from an agent, as every answer to the pause is', async () => {
    const { pause, events } = await pauseWith()
    const decision = pause.decide(failure(USAGE_LIMIT))
    const card = await waitForCard(events)

    expect(answer(card, TRY_AGAIN, 'automation')).toMatchObject({
      ok: false,
      error: { code: 'interaction-requires-person' },
    })

    answer(card, { kind: 'confirm', accepted: false })
    await decision
  })

  it('tells surfaces without the card that the person may try again', async () => {
    const { pause, events } = await pauseWith()
    const decision = pause.decide(failure(NO_RESET))
    const card = await waitForCard(events)

    expect(card.message).toContain('Pick another model to continue on, try again now, or stop')

    answer(card, { kind: 'confirm', accepted: false })
    await decision
  })
})

describe('the automatic resume at the reset (#735)', () => {
  it('names the resume time on a usage limit whatever the switch says', async () => {
    const { pause, events, resumeWaits } = await pauseWith()
    const decision = pause.decide(failure(USAGE_LIMIT))
    const card = await waitForCard(events)

    expect(card.usageLimit?.resumesAt).toBe(RESET_AT)
    expect(resumeWaits.map((wait) => wait.at)).toEqual([RESET_AT])

    answer(card, { kind: 'confirm', accepted: false })
    await decision
    expect(resumeWaits[0]?.signal.aborted).toBe(true)
  })

  it.each([
    ['exhausted credits', CREDITS],
    ['a limit with no reset time', NO_RESET],
  ])('never resumes by itself on %s', async (_name, message) => {
    useSettings(RESUME_ON)
    const { pause, events, resumeWaits } = await pauseWith()
    const decision = pause.decide(failure(message))
    const card = await waitForCard(events)

    expect(card.usageLimit?.resumesAt).toBeUndefined()
    expect(resumeWaits).toEqual([])

    answer(card, { kind: 'confirm', accepted: false })
    await decision
  })

  it('waits for the person when the reset is already past as the card opens', async () => {
    useSettings(RESUME_ON)
    const { pause, events, resumeWaits } = await pauseWith({ now: () => RESET_AT + 1 })
    const decision = pause.decide(failure(USAGE_LIMIT))
    const card = await waitForCard(events)

    expect(card.usageLimit?.resumesAt).toBeUndefined()
    expect(resumeWaits).toEqual([])

    answer(card, { kind: 'confirm', accepted: false })
    await decision
  })

  it('settles the pause with Wait for reset at that time when the switch is on', async () => {
    useSettings(RESUME_ON)
    const { pause, events, resumeWaits } = await pauseWith()
    const decision = pause.decide(failure(USAGE_LIMIT))
    await waitForCard(events)

    resumeWaits[0]?.fire()

    await expect(decision).resolves.toEqual({ kind: 'retry' })
    expect(events).toContainEqual(
      expect.objectContaining({
        type: 'agent_interaction_resolved',
        response: { kind: 'confirm', accepted: true, usageLimit: { choice: 'wait-for-reset' } },
      }),
    )
  })

  it('leaves the pause open for the person when the switch is off at that time', async () => {
    const { pause, events, resumeWaits } = await pauseWith()
    const decision = pause.decide(failure(USAGE_LIMIT))
    const card = await waitForCard(events)

    resumeWaits[0]?.fire()
    await vi.waitFor(() => expect(resumeWaits).toHaveLength(1))
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(events.some((event) => event.type === 'agent_interaction_resolved')).toBe(false)

    // A switch turned on after that time does nothing for this card.
    useSettings(RESUME_ON)
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(events.some((event) => event.type === 'agent_interaction_resolved')).toBe(false)

    answer(card, TRY_AGAIN)
    await expect(decision).resolves.toEqual({ kind: 'retry' })
  })

  it('makes exactly one decision when the person answers as the resume comes', async () => {
    useSettings(RESUME_ON)
    const { pause, events, resumeWaits } = await pauseWith()
    const decision = pause.decide(failure(USAGE_LIMIT))
    const card = await waitForCard(events)

    expect(answer(card, { kind: 'confirm', accepted: false })).toMatchObject({ ok: true })
    resumeWaits[0]?.fire()

    await expect(decision).resolves.toEqual({ kind: 'stop' })
    expect(
      settleAgentLoopInteractionByHost({
        sessionId: SESSION_ID,
        runId: RUN_ID,
        interactionId: card.interactionId,
        response: { kind: 'confirm', accepted: true, usageLimit: { choice: 'wait-for-reset' } },
      }),
    ).toBe(false)
    expect(events.filter((event) => event.type === 'agent_interaction_resolved')).toHaveLength(1)
  })

  it('ends as a stopped Run when Stop comes while the resume reads the switch', async () => {
    useSettings(RESUME_ON)
    const controller = new AbortController()
    const { pause, events, resumeWaits } = await pauseWith({ controller })
    const decision = pause.decide(failure(USAGE_LIMIT))
    await waitForCard(events)

    // The reset comes, and Stop lands before the switch has been read.
    resumeWaits[0]?.fire()
    controller.abort()

    await expect(decision).resolves.toEqual({ kind: 'cancelled' })
    await new Promise((resolve) => setTimeout(resolve, 0))
    const resolved = events.filter((event) => event.type === 'agent_interaction_resolved')
    expect(resolved).toEqual([expect.objectContaining({ status: 'cancelled' })])
  })

  it('keeps a minute between two automatic resumes of one Run', async () => {
    useSettings(RESUME_ON)
    let clock = FAILED_AT
    const { pause, events, resumeWaits } = await pauseWith({ now: () => clock })
    const first = pause.decide(failure(USAGE_LIMIT))
    await waitForCard(events)
    clock = RESET_AT
    resumeWaits[0]?.fire()
    await expect(first).resolves.toEqual({ kind: 'retry' })

    // Refused again at once, naming a reset seconds away.
    const second = pause.decide({
      ...failure('You have hit your ChatGPT usage limit (plus plan). Try again in 5 seconds.'),
      failedAt: clock,
    })
    await vi.waitFor(() => expect(pausedCards(events)).toHaveLength(2))
    const [, again] = pausedCards(events)

    expect(again?.usageLimit?.resetsAt).toBe(RESET_AT + 5_000)
    expect(again?.usageLimit?.resumesAt).toBe(RESET_AT + MINUTE_MS)
    expect(resumeWaits[1]?.at).toBe(RESET_AT + MINUTE_MS)

    if (again) answer(again, { kind: 'confirm', accepted: false })
    await second
  })

  it('leaves an overdue resume to the Host when the deadline’s timer runs first after sleep', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    useSettings(RESUME_ON)
    const releaseDeadline = registerAgentLoopInteractionDeadline({
      runId: RUN_ID,
      timeoutMs: MINUTE_MS,
      onTimeout: () => undefined,
    })
    let clock = FAILED_AT
    const { pause, events, resumeWaits } = await pauseWith({ now: () => clock })
    const decision = pause.decide(failure(USAGE_LIMIT))
    await vi.waitFor(() => expect(pausedCards(events)).toHaveLength(1))

    // The computer slept past the reset; the resume's own wait has not noticed yet.
    clock = RESET_AT + 60 * MINUTE_MS
    await vi.advanceTimersByTimeAsync(MINUTE_MS)
    expect(events.some((event) => event.type === 'agent_interaction_resolved')).toBe(false)

    resumeWaits[0]?.fire()
    await expect(decision).resolves.toEqual({ kind: 'retry' })
    releaseDeadline()
  })

  it('does not end the pause at the Run’s deadline while a resume is coming and the switch is on', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    useSettings(RESUME_ON)
    const releaseDeadline = registerAgentLoopInteractionDeadline({
      runId: RUN_ID,
      timeoutMs: MINUTE_MS,
      onTimeout: () => undefined,
    })
    const { pause, events, resumeWaits } = await pauseWith()
    const decision = pause.decide(failure(USAGE_LIMIT))
    await vi.waitFor(() => expect(pausedCards(events)).toHaveLength(1))

    await vi.advanceTimersByTimeAsync(5 * MINUTE_MS)
    expect(events.some((event) => event.type === 'agent_interaction_resolved')).toBe(false)

    // Turned off, the deadline ends it at the next check, as it does without a resume.
    useSettings(DEFAULT_SETTINGS)
    await vi.advanceTimersByTimeAsync(MINUTE_MS)
    await expect(decision).resolves.toEqual({ kind: 'stop' })
    expect(events).toContainEqual(
      expect.objectContaining({ type: 'agent_interaction_resolved', status: 'errored' }),
    )
    expect(resumeWaits[0]?.signal.aborted).toBe(true)
    releaseDeadline()
  })
})
