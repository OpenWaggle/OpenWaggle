import type {
  AgentLoopConfirmInteraction,
  AgentLoopInteractionResponse,
} from '@shared/types/agent-loop-interaction'
import { SessionId } from '@shared/types/brand'
import type { AgentTransportEvent } from '@shared/types/stream'
import { afterEach, describe, expect, it } from 'vitest'
import type { OutsideContent } from '../../../domain/memory/outside-content'
import {
  clearAgentLoopInteractionBrokerForTests,
  submitAgentLoopInteractionResponse,
} from '../../agent-loop-interaction-broker'
import { createNoteMutationApproval, type NoteMutation } from '../note-mutation-approval'

afterEach(() => {
  clearAgentLoopInteractionBrokerForTests()
})

const SESSION_ID = SessionId('chat-1')
const WEB_PAGE: OutsideContent = { kind: 'web-page', toolName: 'fetch_content' }
const SAVE: NoteMutation = { kind: 'save', text: 'Booking reference QX7K2P' }

function approvalWith(options: {
  readonly outside?: OutsideContent
  readonly askEverySave?: boolean
  readonly signal?: AbortSignal
}) {
  const cards: AgentLoopConfirmInteraction[] = []
  const onEvent = (event: AgentTransportEvent) => {
    if (event.type === 'agent_interaction_request' && event.interaction.kind === 'confirm') {
      cards.push(event.interaction)
    }
  }
  const approval = createNoteMutationApproval({
    sessionId: SESSION_ID,
    runId: 'run-1',
    outsideContent: () => options.outside ?? null,
    askEverySave: options.askEverySave ?? false,
    onEvent,
    signal: options.signal ?? new AbortController().signal,
  })
  return { approval, cards }
}

function answer(
  card: AgentLoopConfirmInteraction | undefined,
  response: AgentLoopInteractionResponse,
) {
  if (!card) throw new Error('Expected an approval card')
  return submitAgentLoopInteractionResponse(
    {
      sessionId: SESSION_ID,
      runId: 'run-1',
      interactionId: card.interactionId,
      kind: 'confirm',
      response,
    },
    { respondent: 'person' },
  )
}

describe('the approval before a note mutation', () => {
  it('lets a save go ahead without a card when the Run read nothing from outside', async () => {
    const { approval, cards } = approvalWith({})
    await expect(approval.decide(SAVE)).resolves.toEqual({ kind: 'go-ahead' })
    expect(cards).toEqual([])
  })

  it.each([
    ['declines', { kind: 'confirm', accepted: false }, { kind: 'declined' }],
    ['approves', { kind: 'confirm', accepted: true }, { kind: 'approved' }],
    [
      'edits and approves',
      { kind: 'confirm', accepted: true, noteText: 'Lisbon booking is QX7K2P' },
      { kind: 'approved', editedText: 'Lisbon booking is QX7K2P' },
    ],
    [
      'approves its text unchanged from the editor',
      { kind: 'confirm', accepted: true, noteText: SAVE.text },
      { kind: 'approved' },
    ],
  ] as const)('reports the user who %s', async (_label, response, decision) => {
    const { approval, cards } = approvalWith({ outside: WEB_PAGE })
    const decided = approval.decide(SAVE)
    expect(answer(cards[0], response)).toMatchObject({ ok: true })
    await expect(decided).resolves.toEqual(decision)
  })

  it.each([
    [
      'after outside content',
      { outside: WEB_PAGE },
      'This turn read a web page, so a save needs your OK.',
    ],
    [
      'when the user asked to approve every save',
      { askEverySave: true },
      'You asked to approve every save.',
    ],
  ])('asks on a card that says why %s', async (_label, options, reason) => {
    const { approval, cards } = approvalWith(options)
    const decided = approval.decide(SAVE)
    expect(cards).toEqual([
      expect.objectContaining({
        title: 'Save this note?',
        message: `Booking reference QX7K2P\n\n${reason}`,
        purpose: 'user-input',
        // Only a person answers it: the Host refuses an agent, the CLI and MCP.
        respondents: 'person',
        note: { change: 'save', text: 'Booking reference QX7K2P', reason },
      }),
    ])
    answer(cards[0], { kind: 'confirm', accepted: false })
    await decided
  })

  it('shows the details a save keeps, so the user approves what is saved', async () => {
    const { approval, cards } = approvalWith({ outside: WEB_PAGE })
    const decided = approval.decide({ ...SAVE, details: 'Flight TP 1234 on 3 March.' })
    expect(cards[0]).toMatchObject({
      message:
        'Booking reference QX7K2P\n\nDetails:\nFlight TP 1234 on 3 March.\n\nThis turn read a web page, so a save needs your OK.',
      note: { change: 'save', text: SAVE.text, details: 'Flight TP 1234 on 3 March.' },
    })
    answer(cards[0], { kind: 'confirm', accepted: false })
    await decided
  })

  it('asks before a removal too, which cannot be edited', async () => {
    const { approval, cards } = approvalWith({ outside: WEB_PAGE })
    const decided = approval.decide({ kind: 'remove', texts: ['Answers in Spanish.'] })
    expect(cards[0]).toMatchObject({
      title: 'Remove this note?',
      respondents: 'person',
      note: { change: 'remove', text: 'Answers in Spanish.' },
    })
    expect(answer(cards[0], { kind: 'confirm', accepted: true, noteText: 'x' })).toMatchObject({
      ok: false,
      error: { code: 'invalid-response-payload' },
    })
    answer(cards[0], { kind: 'confirm', accepted: true })
    await expect(decided).resolves.toEqual({ kind: 'approved' })
  })

  it('names the notes a correction replaces, and asks about several removals at once', async () => {
    const { approval, cards } = approvalWith({ outside: WEB_PAGE })
    const corrected = approval.decide({
      kind: 'save',
      text: 'Answers in Spanish.',
      replaces: ['Answers in French.'],
    })
    expect(cards[0]).toMatchObject({
      title: 'Update this note?',
      message: expect.stringContaining('Answers in Spanish.\n\nReplaces:\nAnswers in French.'),
      note: { change: 'save', text: 'Answers in Spanish.', replaces: ['Answers in French.'] },
    })
    answer(cards[0], { kind: 'confirm', accepted: true })
    await corrected
    const removed = approval.decide({ kind: 'remove', texts: ['One.', 'Two.'] })
    expect(cards[1]).toMatchObject({
      title: 'Remove these notes?',
      note: { change: 'remove', text: 'One.\nTwo.' },
    })
    expect(cards[1]?.note).not.toHaveProperty('replaces')
    answer(cards[1], { kind: 'confirm', accepted: false })
    await expect(removed).resolves.toEqual({ kind: 'declined' })
  })

  it('refuses edited text with a declined save', async () => {
    const { approval, cards } = approvalWith({ outside: WEB_PAGE })
    const decided = approval.decide(SAVE)
    expect(answer(cards[0], { kind: 'confirm', accepted: false, noteText: 'x' })).toMatchObject({
      ok: false,
    })
    answer(cards[0], { kind: 'confirm', accepted: false })
    await decided
  })

  it('is unanswered when the Run stops while the card waits', async () => {
    const controller = new AbortController()
    const { approval } = approvalWith({ outside: WEB_PAGE, signal: controller.signal })
    const decided = approval.decide(SAVE)
    controller.abort()
    await expect(decided).resolves.toEqual({ kind: 'unanswered' })
  })
})
