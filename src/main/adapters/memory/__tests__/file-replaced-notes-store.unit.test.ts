import { readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import * as Effect from 'effect/Effect'
import { describe, expect, it } from 'vitest'
import { temporaryTestDirectory } from '../../../test-support/temporary-test-directory'
import { createFileReplacedNotesStore } from '../file-replaced-notes-store'

async function harness(cap?: number) {
  const file = path.join(await temporaryTestDirectory('replaced-notes-'), 'replaced.json')
  const store = createFileReplacedNotesStore(file, cap)
  const which = (ids: readonly string[]) => Effect.runPromise(store.which(ids))
  return { file, store, which }
}

describe('the notes corrections replaced (#622)', () => {
  it('keeps replaced note IDs until the notes are saved again', async () => {
    const { store, which } = await harness()
    expect(await which(['n_a'])).toEqual(new Set())

    await Effect.runPromise(store.add(['n_a', 'n_b']))
    expect(await which(['n_a', 'n_b', 'n_c'])).toEqual(new Set(['n_a', 'n_b']))

    await Effect.runPromise(store.remove(['n_a']))
    expect(await which(['n_a', 'n_b'])).toEqual(new Set(['n_b']))
  })

  it('keeps only IDs, the newest when it passes its cap', async () => {
    const { file, store, which } = await harness(2)
    await Effect.runPromise(store.add(['n_a']))
    await Effect.runPromise(store.add(['n_b']))
    await Effect.runPromise(store.add(['n_c']))

    expect(await which(['n_a', 'n_b', 'n_c'])).toEqual(new Set(['n_b', 'n_c']))
    expect(JSON.parse(await readFile(file, 'utf8'))).toEqual({
      version: 1,
      noteIds: ['n_b', 'n_c'],
    })
  })

  it('reads an unreadable file as empty, and writes over it', async () => {
    const { file, store, which } = await harness()
    await writeFile(file, '{ not json')
    expect(await which(['n_a'])).toEqual(new Set())

    await Effect.runPromise(store.add(['n_a']))
    expect(await which(['n_a'])).toEqual(new Set(['n_a']))
  })
})
