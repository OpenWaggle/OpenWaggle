import type { MemoryProviderDefinition, MemoryProviderScope } from '../memory.js'
import { assertContract, CONTRACT_SIGNAL } from './memory-contract-assertions.js'
import {
  MEMORY_REFUSAL_REASON_MAX_LENGTH,
  memoryRefusalReason,
  plainRefusalReason,
} from './memory-refusal.js'

export interface MemoryProviderRefusedWriteContext {
  readonly scope: MemoryProviderScope
  readonly signal: AbortSignal
}

/** A write the provider refuses (`refusedWrites`). */
export interface MemoryProviderRefusedWriteCase {
  /** What is refused, for the test's name: `'a note that two pages carry'`. */
  readonly name: string
  /** Puts the store in the state the write is refused in, before the notes are compared. */
  readonly arrange?: (
    provider: MemoryProviderDefinition,
    context: MemoryProviderRefusedWriteContext,
  ) => void | Promise<void>
  /** The `save`, `delete` or `setLoad` call that must be refused. */
  readonly attempt: (
    provider: MemoryProviderDefinition,
    context: MemoryProviderRefusedWriteContext,
  ) => Promise<unknown>
}

async function notesText(provider: MemoryProviderDefinition, scope: MemoryProviderScope) {
  const { notes } = await provider.list({ scope, expiry: 'all', signal: CONTRACT_SIGNAL })
  const shown = notes.map((note) => [note.id, note.text, note.details, note.load])
  return JSON.stringify(
    shown.sort((left, right) => String(left[0]).localeCompare(String(right[0]))),
  )
}

async function rejectionOf(attempt: () => Promise<unknown>) {
  try {
    await attempt()
    return null
  } catch (error) {
    return { error }
  }
}

export async function verifyRefusedWrite(
  provider: MemoryProviderDefinition,
  scope: MemoryProviderScope,
  refused: MemoryProviderRefusedWriteCase,
) {
  const context = { scope, signal: CONTRACT_SIGNAL }
  await refused.arrange?.(provider, context)
  const before = await notesText(provider, scope)
  const rejection = await rejectionOf(() => refused.attempt(provider, context))
  assertContract(rejection !== null, `${refused.name}: the write must be refused, not done.`)
  const given = memoryRefusalReason(rejection.error)
  assertContract(
    given !== undefined,
    `${refused.name}: must reject with MemoryProviderRefusedError, or its reason is never shown.`,
  )
  const reason = plainRefusalReason(given)
  assertContract(reason.length > 0, `${refused.name}: the reason must hold text a person can read.`)
  assertContract(
    Array.from(reason).length <= MEMORY_REFUSAL_REASON_MAX_LENGTH,
    `${refused.name}: the reason must be at most ${MEMORY_REFUSAL_REASON_MAX_LENGTH} characters.`,
  )
  assertContract(
    (await notesText(provider, scope)) === before,
    `${refused.name}: a refused write must change no note.`,
  )
}
