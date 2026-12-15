import { fauxAssistantMessage, fauxToolCall } from '@earendil-works/pi-ai'
import { describe, expect, it } from 'vitest'
import {
  conversationOf,
  createHarness,
  memorySection,
  openingOf,
  savedNotes,
  UPDATE_HEADING,
  updatesIn,
} from './memory-extension.test-support'

/** Notes saved or changed elsewhere reach an open Chat as a hidden message (#622 decision 3). */
describe('note updates in a Pi Chat Run', () => {
  it('tells an open Chat about a note saved in another Chat before its next message, once', async () => {
    const harness = await createHarness()
    try {
      await harness.run('chat-a', 'Hello', [fauxAssistantMessage('Hi.')])
      await harness.run('chat-b', 'Please always answer me in Spanish.', [
        fauxAssistantMessage(fauxToolCall('save_note', { text: 'Answers in Spanish.' })),
        fauxAssistantMessage('Guardado.'),
      ])
      await harness.run('chat-a', 'Next question', [fauxAssistantMessage('Sure.')])
      await harness.run('chat-a', 'One more', [fauxAssistantMessage('Okay.')])

      const [saved] = await savedNotes(harness)
      if (!saved) throw new Error('Expected the save_note call to save a note')
      const next = conversationOf(harness.requests[3])
      const update = next.findIndex((message) => message.includes(UPDATE_HEADING))
      expect(next[update]).toContain(`- [${saved.id}] Answers in Spanish.`)
      expect(update).toBeLessThan(next.findIndex((message) => message.includes('Next question')))
      // The opening is left as the Chat began; the change arrives as a conversation message.
      expect(openingOf(harness.requests[3])).toBe(openingOf(harness.requests[0]))
      expect(updatesIn(harness.requests[4])).toHaveLength(1)
    } finally {
      await harness.dispose()
    }
  })

  it('sends an update once when the Host stopped before recording its delivery', async () => {
    const harness = await createHarness()
    try {
      await harness.run('chat-a', 'Hello', [fauxAssistantMessage('Hi.')])
      await harness.run('chat-b', 'Remember I like tea.', [
        fauxAssistantMessage(fauxToolCall('save_note', { text: 'Likes tea.' })),
        fauxAssistantMessage('Noted.'),
      ])
      const { onPendingUpdatesDelivered: _unrecorded, ...lost } = await harness.prepare('chat-a')
      await harness.runWith('chat-a', 'Next question', [fauxAssistantMessage('Sure.')], lost)
      await harness.run('chat-a', 'One more', [fauxAssistantMessage('Okay.')])
      await harness.run('chat-a', 'And another', [fauxAssistantMessage('Fine.')])

      expect(updatesIn(harness.requests[3])).toHaveLength(1)
      expect(updatesIn(harness.requests[4])).toHaveLength(1)
      expect(updatesIn(harness.requests[5])).toHaveLength(1)
    } finally {
      await harness.dispose()
    }
  })

  it('never tells a Chat about its own saves', async () => {
    const harness = await createHarness()
    try {
      await harness.run('chat-a', 'Remember I like tea.', [
        fauxAssistantMessage(fauxToolCall('save_note', { text: 'Likes tea.' })),
        fauxAssistantMessage('Noted.'),
      ])
      await harness.run('chat-a', 'Thanks', [fauxAssistantMessage('You are welcome.')])

      expect(updatesIn(harness.requests[2])).toEqual([])
    } finally {
      await harness.dispose()
    }
  })

  it("tells an open Chat about another Chat's correction and removal, and never echoes them back", async () => {
    const harness = await createHarness()
    try {
      await harness.run('chat-a', 'Remember I like tea.', [
        fauxAssistantMessage(fauxToolCall('save_note', { text: 'Likes tea.' })),
        fauxAssistantMessage('Noted.'),
      ])
      await harness.run('chat-b', 'Hello', [fauxAssistantMessage('Hi.')])
      const [tea] = await savedNotes(harness)
      if (!tea) throw new Error('Expected the save_note call to save a note')
      await harness.run('chat-a', 'Actually, green tea.', [
        fauxAssistantMessage(
          fauxToolCall('save_note', { text: 'Likes green tea.', replaces: [tea.id] }),
        ),
        fauxAssistantMessage('Updated.'),
      ])
      const [greenTea] = await savedNotes(harness)
      if (!greenTea) throw new Error('Expected the correction to save a note')
      await harness.run('chat-b', 'Next question', [fauxAssistantMessage('Sure.')])
      await harness.run('chat-a', 'Forget my tea.', [
        fauxAssistantMessage(fauxToolCall('save_note', { replaces: [greenTea.id] })),
        fauxAssistantMessage('Forgotten.'),
      ])
      await harness.run('chat-b', 'One more', [fauxAssistantMessage('Okay.')])
      await harness.run('chat-a', 'Thanks', [fauxAssistantMessage('You are welcome.')])

      const [corrected] = updatesIn(harness.requests[5])
      expect(corrected).toContain(`Added to Personal notes:\\n- [${greenTea.id}] Likes green tea.`)
      expect(corrected).toContain(`- [${tea.id}] Likes tea.`)
      const removed = updatesIn(harness.requests[8]).at(-1)
      expect(removed).toContain(`load on demand:\\n- [${greenTea.id}] Likes green tea.`)
      expect(await savedNotes(harness)).toEqual([])
      // Chat A made both changes itself, so it is told about neither.
      expect(harness.requests.slice(0, 5).flatMap(updatesIn)).toEqual([])
      expect(updatesIn(harness.requests[6])).toEqual([])
      expect(updatesIn(harness.requests[7])).toEqual([])
      expect(updatesIn(harness.requests[9])).toEqual([])
    } finally {
      await harness.dispose()
    }
  })

  it('rebuilds the opening with the current notes after a compaction, with no update', async () => {
    const harness = await createHarness()
    try {
      await harness.run('chat-a', 'Hello '.repeat(200), [fauxAssistantMessage('Hi.')])
      await harness.run('chat-a', 'And more '.repeat(200), [fauxAssistantMessage('Yes.')])
      await harness.run('chat-b', 'Remember I like tea.', [
        fauxAssistantMessage(fauxToolCall('save_note', { text: 'Likes tea.' })),
        fauxAssistantMessage('Noted.'),
      ])
      await harness.compact('chat-a')
      await harness.run('chat-a', 'Next question', [fauxAssistantMessage('Sure.')])

      const next = harness.requests.at(-1)
      expect(memorySection(next)).toContain('Likes tea.')
      expect(updatesIn(next)).toEqual([])
    } finally {
      await harness.dispose()
    }
  })

  it('rebuilds the opening when a Run compacts before its first request', async () => {
    const harness = await createHarness({ compaction: { maxThresholdTokens: 500 } })
    try {
      await harness.run('chat-a', 'Hello '.repeat(2000), [fauxAssistantMessage('Hi.')])
      await harness.run('chat-b', 'Remember I like tea.', [
        fauxAssistantMessage(fauxToolCall('save_note', { text: 'Likes tea.' })),
        fauxAssistantMessage('Noted.'),
      ])
      await harness.run('chat-a', 'Next question', [
        fauxAssistantMessage('Summary of the conversation so far.'),
        fauxAssistantMessage('Sure.'),
      ])
      await harness.run('chat-a', 'One more', [fauxAssistantMessage('Okay.')])

      const [, , , summaryRequest, afterCompaction, nextRun] = harness.requests
      expect(conversationOf(summaryRequest).join('\n')).toContain('Hello Hello')
      expect(conversationOf(afterCompaction)[0]).toContain('The conversation history before')
      expect(memorySection(afterCompaction)).toContain('Likes tea.')
      // The next Run opens with the rebuilt opening, and gets no second update.
      expect(memorySection(nextRun)).toBe(memorySection(afterCompaction))
      expect(updatesIn(nextRun)).toEqual(updatesIn(afterCompaction))
    } finally {
      await harness.dispose()
    }
  })
})
