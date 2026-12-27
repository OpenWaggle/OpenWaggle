import { describe, expect, it } from 'vitest'
import {
  defineMemoryProvider,
  type MemoryProviderDefinition,
  MemoryProviderRefusedError,
} from '../index.js'
import { type MemoryProviderRefusedWriteCase, runMemoryProviderContractTests } from '../testing.js'
import { createInMemoryReadWriteProvider } from './memory-provider-fixtures.js'

const LOCKED_REASON = 'The note is locked. Unlock it in the app that keeps it, and try again.'

/** A provider that will not change a note whose text says it is locked. */
function lockingProvider(refuse: () => Error, writesFirst = false) {
  const inner = createInMemoryReadWriteProvider({
    scopes: ['personal'],
    includeListBySourceSession: false,
  })
  return defineMemoryProvider({
    ...inner,
    async delete(request) {
      const { notes } = await inner.list({ scope: request.scope })
      const locked = notes.some((note) => request.ids.includes(note.id) && note.text === 'Locked')
      if (!locked) return inner.delete(request)
      if (writesFirst) await inner.delete(request)
      throw refuse()
    },
  })
}

const LOCKED_DELETE: MemoryProviderRefusedWriteCase = {
  name: 'to delete a locked note',
  arrange: async (provider, { scope, signal }) => {
    if (provider.readOnly) return
    const note = { id: 'locked', text: 'Locked', createdAt: 1, updatedAt: 1 }
    await provider.save({
      scope,
      signal,
      note: { ...note, load: 'on-demand', generatedBy: 'agent' },
    })
  },
  attempt: async (provider, { scope, signal }) =>
    provider.readOnly ? undefined : provider.delete({ scope, ids: ['locked'], signal }),
}

runMemoryProviderContractTests({
  name: 'contract suite: provider that refuses a write with a reason',
  runner: { describe, it },
  createProvider: () => lockingProvider(() => new MemoryProviderRefusedError(LOCKED_REASON)),
  refusedWrites: [LOCKED_DELETE],
})

describe('contract suite: refusedWrites', () => {
  function refusedCase(provider: MemoryProviderDefinition) {
    const cases = new Map<string, () => void | Promise<void>>()
    runMemoryProviderContractTests({
      runner: { describe: (_name, fn) => fn(), it: (name, fn) => void cases.set(name, fn) },
      createProvider: () => provider,
      refusedWrites: [LOCKED_DELETE],
    })
    const run = cases.get('refuses to delete a locked note with a reason, and changes no note')
    if (run === undefined) throw new Error('The refused write has no test')
    return async () => run()
  }
  const refusal = (reason: string) => () => new MemoryProviderRefusedError(reason)

  it.each([
    ['an ordinary error', lockingProvider(() => new Error(LOCKED_REASON)), /never shown/u],
    ['an empty reason', lockingProvider(refusal(' ')), /text a person can read/u],
    [
      'a reason nobody can read',
      lockingProvider(refusal('\u0007\u200b')),
      /text a person can read/u,
    ],
    ['a reason over 300 characters', lockingProvider(refusal('😀'.repeat(301))), /at most 300/u],
    ['a refusal after the write', lockingProvider(refusal(LOCKED_REASON), true), /change no note/u],
    [
      'no refusal at all',
      createInMemoryReadWriteProvider({ scopes: ['personal'], includeListBySourceSession: false }),
      /must be refused, not done/u,
    ],
  ])('fails for %s', async (_name, provider, message) => {
    await expect(refusedCase(provider)()).rejects.toThrow(message)
  })

  it('counts a reason in characters, as OpenWaggle does, not in UTF-16 units', async () => {
    await expect(refusedCase(lockingProvider(refusal('😀'.repeat(300))))()).resolves.toBeUndefined()
  })
})
