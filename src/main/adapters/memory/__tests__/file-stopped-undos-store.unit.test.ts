import { readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import * as Effect from 'effect/Effect'
import { describe, expect, it } from 'vitest'
import { temporaryTestDirectory } from '../../../test-support/temporary-test-directory'
import { createFileStoppedUndosStore } from '../file-stopped-undos-store'

async function harness(cap?: number) {
  const file = path.join(await temporaryTestDirectory('stopped-undos-'), 'stopped.json')
  const store = createFileStoppedUndosStore(file, cap)
  return { file, store }
}

const row = (toolCallId: string, sessionId = 'chat-1') => ({ sessionId, toolCallId })

describe('the Undos of note changes that stopped partway (#622)', () => {
  it('keeps the notes each row’s Undo left until it is cleared', async () => {
    const { store } = await harness()
    expect(await Effect.runPromise(store.remaining(row('call-a')))).toBeUndefined()

    await Effect.runPromise(store.record(row('call-a'), ['n_a', 'n_b']))
    await Effect.runPromise(store.record(row('call-a'), ['n_b']))
    expect(await Effect.runPromise(store.remaining(row('call-a')))).toEqual(['n_b'])
    // The same tool call in another Session is another row.
    expect(await Effect.runPromise(store.remaining(row('call-a', 'chat-2')))).toBeUndefined()

    await Effect.runPromise(store.clear(row('call-a')))
    expect(await Effect.runPromise(store.remaining(row('call-a')))).toBeUndefined()
  })

  it('forgets every row of one Session', async () => {
    const { store } = await harness()
    await Effect.runPromise(store.record(row('call-a'), ['n_a']))
    await Effect.runPromise(store.record(row('call-b'), ['n_b']))
    await Effect.runPromise(store.record(row('call-c', 'chat-2'), ['n_c']))

    await Effect.runPromise(store.forgetSession('chat-1'))
    expect(await Effect.runPromise(store.remaining(row('call-a')))).toBeUndefined()
    expect(await Effect.runPromise(store.remaining(row('call-b')))).toBeUndefined()
    expect(await Effect.runPromise(store.remaining(row('call-c', 'chat-2')))).toEqual(['n_c'])
  })

  it('keeps only IDs, the newest rows when it passes its cap', async () => {
    const { file, store } = await harness(2)
    await Effect.runPromise(store.record(row('call-a'), ['n_a']))
    await Effect.runPromise(store.record(row('call-b'), ['n_b']))
    await Effect.runPromise(store.record(row('call-c'), ['n_c']))

    expect(JSON.parse(await readFile(file, 'utf8'))).toEqual({
      version: 1,
      undos: [
        { sessionId: 'chat-1', toolCallId: 'call-b', noteIds: ['n_b'] },
        { sessionId: 'chat-1', toolCallId: 'call-c', noteIds: ['n_c'] },
      ],
    })
  })

  it('reads an unreadable file as empty, and writes over it', async () => {
    const { file, store } = await harness()
    await writeFile(file, '{ not json')
    expect(await Effect.runPromise(store.remaining(row('call-a')))).toBeUndefined()

    await Effect.runPromise(store.record(row('call-a'), ['n_a']))
    expect(await Effect.runPromise(store.remaining(row('call-a')))).toEqual(['n_a'])
  })
})
