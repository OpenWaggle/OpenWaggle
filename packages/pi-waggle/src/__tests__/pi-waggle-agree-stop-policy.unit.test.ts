import type { AgentEndEvent } from '@earendil-works/pi-coding-agent'
import type { WaggleConfig } from '@openwaggle/waggle-core'
import { describe, expect, it } from 'vitest'
import {
  createPiWaggleStopPolicyState,
  evaluatePiWaggleStopPolicy,
  type PiWaggleStopPolicyState,
  summarizePiWaggleTurnMessages,
} from '../stop-policy.js'

const MAX_TURNS = 6

function config(stopEarlyOnAgreement = true) {
  return {
    mode: 'sequential',
    agents: [
      { label: 'Architect', model: 'openai/gpt-5.5', roleDescription: 'Designs', color: 'blue' },
      { label: 'Reviewer', model: 'openai/gpt-5.5', roleDescription: 'Reviews', color: 'amber' },
    ],
    stop: { stopEarlyOnAgreement, maxTurns: MAX_TURNS },
  } satisfies WaggleConfig
}

type Message = AgentEndEvent['messages'][number]

function assistant(
  text: string,
  calls: readonly { id: string; name: string; args?: Record<string, string> }[] = [],
) {
  return {
    role: 'assistant',
    content: [
      { type: 'text', text },
      ...calls.map((call) => ({
        type: 'toolCall' as const,
        id: call.id,
        name: call.name,
        arguments: call.args ?? {},
      })),
    ],
    api: 'openai-completions',
    provider: 'openai',
    model: 'gpt-5.5',
    usage: {
      input: 0,
      output: 0,
      cacheRead: 0,
      cacheWrite: 0,
      totalTokens: 0,
      cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
    },
    stopReason: 'stop',
    timestamp: Date.now(),
  } satisfies Message
}

function result(toolCallId: string, toolName: string, isError = false) {
  return {
    role: 'toolResult',
    toolCallId,
    toolName,
    content: [{ type: 'text', text: 'ok' }],
    isError,
    timestamp: Date.now(),
  } satisfies Message
}

function agreeTurn(reason?: string) {
  return [
    assistant('Nothing left to add from me on this.', [
      { id: 'agree-1', name: 'waggle_agree', args: reason ? { reason } : {} },
    ]),
    result('agree-1', 'waggle_agree'),
  ]
}

function editAndAgreeTurn() {
  return [
    assistant('I fixed the typo myself, nothing else from me.', [
      { id: 'edit-1', name: 'edit' },
      { id: 'agree-1', name: 'waggle_agree' },
    ]),
    result('edit-1', 'edit'),
    result('agree-1', 'waggle_agree'),
  ]
}

function substantiveTurn() {
  return [assistant('Actually, the retry path needs its own test before we can ship this.')]
}

function play(input: {
  readonly turns: readonly (readonly Message[])[]
  readonly waggleConfig?: WaggleConfig
}) {
  const waggleConfig = input.waggleConfig ?? config()
  let state: PiWaggleStopPolicyState = createPiWaggleStopPolicyState()
  const decisions = input.turns.map((messages, turnNumber) => {
    const decision = evaluatePiWaggleStopPolicy({
      config: waggleConfig,
      turnNumber,
      summary: summarizePiWaggleTurnMessages(messages),
      state,
      agentLabel: turnNumber % 2 === 0 ? 'Architect' : 'Reviewer',
    })
    state = decision.state
    return decision
  })
  return decisions
}

describe('pi-waggle waggle_agree stop logic', () => {
  it('summarizes a successful waggle_agree call and its reason', () => {
    const summary = summarizePiWaggleTurnMessages(agreeTurn('The plan holds.'))

    expect(summary).toMatchObject({ calledAgree: true, agreeReason: 'The plan holds.' })
    expect(summary.madeChanges).toBe(false)
  })

  it('ignores a failed waggle_agree call', () => {
    const summary = summarizePiWaggleTurnMessages([
      assistant('Done.', [{ id: 'a', name: 'waggle_agree' }]),
      result('a', 'waggle_agree', true),
    ])

    expect(summary.calledAgree).toBe(false)
  })

  it('notes a turn that edits or writes files', () => {
    expect(summarizePiWaggleTurnMessages(editAndAgreeTurn()).madeChanges).toBe(true)
  })

  it('stops early once both agents called waggle_agree', () => {
    const [first, second] = play({ turns: [agreeTurn(), agreeTurn('Reviewed, all good.')] })

    expect(first?.continue).toBe(true)
    expect(second?.continue).toBe(false)
    expect(second?.stop?.classification).toBe('complete')
    expect(second?.stop?.reason).toContain('waggle_agree')
    expect(second?.consensus?.reached).toBe(true)
  })

  it('does not stop on one call', () => {
    const [first] = play({ turns: [agreeTurn()] })

    expect(first?.continue).toBe(true)
  })

  it('does not stop when the other agent contributes after an agreement', () => {
    const decisions = play({ turns: [agreeTurn(), substantiveTurn(), agreeTurn()] })

    expect(decisions.map((decision) => decision.continue)).toEqual([true, true, true])
  })

  it('stops after the agent that spoke up agrees to its own addition being accepted', () => {
    const decisions = play({
      turns: [agreeTurn(), substantiveTurn(), agreeTurn(), agreeTurn()],
    })

    expect(decisions.at(-1)?.continue).toBe(false)
  })

  it('does not stop when the second agreement came with file changes', () => {
    const decisions = play({ turns: [agreeTurn(), editAndAgreeTurn()] })

    expect(decisions.at(-1)?.continue).toBe(true)
  })

  it('ignores agreement while stopEarlyOnAgreement is off, and the turn limit still ends it', () => {
    const decisions = play({
      waggleConfig: config(false),
      turns: Array.from({ length: MAX_TURNS }, () => agreeTurn()),
    })

    expect(decisions.slice(0, -1).every((decision) => decision.continue)).toBe(true)
    const last = decisions.at(-1)
    expect(last?.continue).toBe(false)
    expect(last?.stop?.reason).toContain('Reached maximum turns')
  })

  it('stops at maxTurns when the agents never agree', () => {
    const decisions = play({ turns: Array.from({ length: MAX_TURNS }, () => substantiveTurn()) })

    expect(decisions.at(-1)?.continue).toBe(false)
    expect(decisions.at(-2)?.continue).toBe(true)
  })
})
