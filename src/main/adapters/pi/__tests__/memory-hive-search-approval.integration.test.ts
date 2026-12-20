import path from 'node:path'
import { fauxAssistantMessage, fauxToolCall } from '@earendil-works/pi-ai'
import type { AgentLoopConfirmInteraction } from '@shared/types/agent-loop-interaction'
import { SupportedModelId } from '@shared/types/brand'
import { DEFAULT_SETTINGS } from '@shared/types/settings'
import * as Effect from 'effect/Effect'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createCombMemoryProvider } from '../../memory/comb-memory-provider'
import { createSessionListener } from '../agent-kernel/session-listener'
import { createMemoryExtension } from '../memory-extension'
import { createRunSessionsExtension } from '../pi-agent-kernel-run'
import {
  cleanupOpenWagglePiSessions,
  createOpenWagglePiSession,
} from './openwaggle-pi-session.test-support'
import { submitAgentLoopInteractionResponse } from '../../../application/agent-loop-interaction-broker'
import { createAgentRunObservers } from '../../../application/agent-run/run-observers'
import { createNoteMutationApproval } from '../../../application/memory/note-mutation-approval'
import { prepareRunMemory } from '../../../application/memory/run-memory'
import { PERSONAL_NOTES } from '../../../domain/memory/note'
import { refreshSessionTranscriptTerms } from '../../../services/session-transcript-term-projection'
import {
  createChat,
  runSql,
  type ScriptedAgent,
  sessionDetail,
  setUpChatHiveHost,
  startPayload,
} from '../../../session-host/__tests__/chat-hive.test-harness'

/**
 * #622 decision 15 (ADR 0088) against the real `hive search` (#622 decision 1): a Chat Run whose
 * search returned a snippet of another Chat's transcript asks before it saves a note, and one whose
 * search found nothing saves at once. The Pi session, the Hive tool, the search over the Host's
 * SQLite catalog and the record of the Run's tools are OpenWaggle's own; only the model is faux.
 */

const { state, getPathMock } = vi.hoisted(() => ({
  state: { userDataDir: '' },
  getPathMock: vi.fn(() => ''),
}))

getPathMock.mockImplementation(() => state.userDataDir)

vi.mock('electron', () => ({
  app: { getPath: getPathMock },
  safeStorage: {
    isEncryptionAvailable: () => false,
    encryptString: (value: string) => Buffer.from(value, 'utf8'),
    decryptString: (value: Buffer) => value.toString('utf8'),
  },
}))

const chatHive = setUpChatHiveHost(state)

afterEach(async () => {
  await cleanupOpenWagglePiSessions()
})

/** A message in `sessionId`'s transcript, indexed for search as the Host indexes one. */
function addMessage(sessionId: string, text: string) {
  return runSql((sql) =>
    Effect.gen(function* () {
      yield* sql`
        INSERT INTO session_nodes (
          id, session_id, pi_entry_type, kind, role, timestamp_ms, content_json, metadata_json,
          branch_hint_id, path_depth, created_order
        ) VALUES (
          ${`${sessionId}-history`}, ${sessionId}, ${'message'}, ${'message'}, ${'assistant'},
          ${1}, ${JSON.stringify({ text })}, ${'{}'}, ${`${sessionId}:main`}, ${0}, ${1_000}
        )
      `
      yield* refreshSessionTranscriptTerms(sql, [sessionId])
    }),
  )
}

interface SearchAndSave {
  readonly query: string
  readonly cards: AgentLoopConfirmInteraction[]
  readonly saved: readonly { readonly text: string; readonly confirmedByUserAt?: number }[]
  readonly searchResult: string
}

/**
 * The Chat's Run, as a real Pi session: the agent runs `hive search` for `query`, then saves a
 * note, and the user approves any card. Resolves with what the Run asked and saved.
 */
function searchThenSave(query: string, folder: string) {
  const outcome = Promise.withResolvers<SearchAndSave>()
  const agent: ScriptedAgent = async (turn) => {
    const detail = await sessionDetail(turn.sessionId)
    const provider = createCombMemoryProvider({ personalFolder: folder })
    const cards: AgentLoopConfirmInteraction[] = []
    const observers = createAgentRunObservers(
      {
        sessionId: turn.sessionId,
        runId: turn.runId,
        onEvent: (event) => {
          if (event.type !== 'agent_interaction_request') return
          const { interaction } = event
          if (interaction.kind !== 'confirm') return
          cards.push(interaction)
          queueMicrotask(() => {
            submitAgentLoopInteractionResponse(
              {
                sessionId: turn.sessionId,
                runId: turn.runId,
                interactionId: interaction.interactionId,
                kind: 'confirm',
                response: { kind: 'confirm', accepted: true },
              },
              { respondent: 'person' },
            )
          })
        },
      },
      [],
    )
    const memory = await Effect.runPromise(
      prepareRunMemory({
        settings: { ...DEFAULT_SETTINGS, memoryInChats: true },
        session: detail,
        worker: false,
        scheduledTask: false,
        provider,
        environment: { current: () => Effect.succeed('env-home') },
        approval: createNoteMutationApproval({
          sessionId: turn.sessionId,
          runId: turn.runId,
          outsideContent: observers.toolRecord.outsideContent,
          askEverySave: false,
          onEvent: observers.onEvent,
          signal: turn.controller.signal,
        }),
      }),
    )
    if (!memory) throw new Error('Expected the Chat Run to get Memory')
    const hive = createRunSessionsExtension(
      { runId: turn.runId, session: detail },
      turn.workingPath,
      detail.projectPath ?? turn.workingPath,
      undefined,
    )
    const { session, faux } = await createOpenWagglePiSession({
      webAccess: false,
      extensionFactories: [hive, createMemoryExtension(memory)],
    })
    const unsubscribe = session.subscribe(
      createSessionListener(
        {
          model: SupportedModelId('test-provider/test-model'),
          onEvent: observers.onEvent,
          sessionEntries: session.sessionManager,
        },
        turn.runId,
      ),
    )
    faux.setResponses([
      fauxAssistantMessage([fauxToolCall('hive', { action: 'search', query })], {
        stopReason: 'toolUse',
      }),
      fauxAssistantMessage([fauxToolCall('save_note', { text: 'Flies to Lisbon on Tuesdays' })], {
        stopReason: 'toolUse',
      }),
      fauxAssistantMessage('Saved.'),
    ])
    try {
      await session.prompt('Which flight did we book? Remember it.')
    } finally {
      unsubscribe()
    }
    const searchResult = JSON.stringify(
      session.messages.find((message) => message.role === 'toolResult'),
    )
    const { notes } = await Effect.runPromise(provider.list({ scope: PERSONAL_NOTES }))
    outcome.resolve({ query, cards, saved: notes, searchResult })
    return 'Done.'
  }
  return { agent, outcome: outcome.promise }
}

describe("a note save after hive search read another Chat's transcript", () => {
  it('waits for the user when the search returned a snippet of another Chat', async () => {
    const earlierChat = await createChat('Plan the trip')
    const chatId = await createChat('Which flight did we book?')
    await addMessage(earlierChat, 'We booked the Lisbon flight for Tuesday morning.')
    const folder = path.join(chatHive.host.root, 'notes', 'personal')
    const run = searchThenSave('Lisbon flight', folder)

    await chatHive.asPerson(startPayload(chatId, 'Which flight?'), run.agent)
    const { cards, saved, searchResult } = await run.outcome

    expect(searchResult).toContain('We booked the Lisbon flight for Tuesday morning.')
    expect(cards).toEqual([
      expect.objectContaining({
        title: 'Save this note?',
        purpose: 'user-input',
        note: {
          change: 'save',
          text: 'Flies to Lisbon on Tuesdays',
          reason: "This turn read another Session's conversation, so a save needs your OK.",
        },
      }),
    ])
    expect(saved).toEqual([
      expect.objectContaining({
        text: 'Flies to Lisbon on Tuesdays',
        confirmedByUserAt: expect.any(Number),
      }),
    ])
  })

  it('saves at once when the search found nothing', async () => {
    const earlierChat = await createChat('Plan the trip')
    const chatId = await createChat('Which flight did we book?')
    await addMessage(earlierChat, 'We booked the Lisbon flight for Tuesday morning.')
    const folder = path.join(chatHive.host.root, 'notes', 'personal')
    const run = searchThenSave('Reykjavik ferry', folder)

    await chatHive.asPerson(startPayload(chatId, 'Which ferry?'), run.agent)
    const { cards, saved, searchResult } = await run.outcome

    expect(searchResult).not.toContain('Lisbon')
    expect(cards).toEqual([])
    expect(saved).toEqual([expect.objectContaining({ text: 'Flies to Lisbon on Tuesdays' })])
    expect(saved[0]).not.toHaveProperty('confirmedByUserAt')
  })
})
