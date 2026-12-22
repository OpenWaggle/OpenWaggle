import type {
  MemoryProviderDefinition,
  MemoryProviderReadNote,
  MemoryProviderScope,
  MemoryProviderStatus,
  MemoryProviderWriteNote,
} from '../memory.js'

const BASE_TIMESTAMP = 1_765_000_000_000
const TIMESTAMP_STEP_MS = 1_000

export function assertContract(condition: boolean, message: string): asserts condition {
  if (!condition) {
    throw new Error(`Memory provider contract violation: ${message}`)
  }
}

export function assertArray(value: readonly unknown[], message: string) {
  assertContract(Array.isArray(value), message)
}

export function assertStringEqual(actual: string | undefined, expected: string, label: string) {
  assertContract(
    actual === expected,
    `${label}: expected ${JSON.stringify(expected)}, received ${JSON.stringify(actual)}.`,
  )
}

export function assertSameIdSet(
  actual: readonly string[],
  expected: readonly string[],
  label: string,
) {
  const actualSorted = [...actual].sort()
  const expectedSorted = [...expected].sort()
  assertContract(
    actualSorted.length === expectedSorted.length &&
      actualSorted.every((id, index) => id === expectedSorted[index]),
    `${label}: expected IDs ${JSON.stringify(expectedSorted)}, received ${JSON.stringify(actualSorted)}.`,
  )
}

export function assertValidReadNote(note: MemoryProviderReadNote, label: string) {
  assertContract(
    typeof note.id === 'string' && note.id.trim().length > 0,
    `${label}: note.id must be a non-empty string.`,
  )
  assertContract(
    typeof note.text === 'string' && note.text.trim().length > 0,
    `${label}: note.text must be a non-empty string.`,
  )
}

export function assertValidStatus(status: MemoryProviderStatus) {
  if (status.state === 'ready') return
  assertContract(
    typeof status.message === 'string' && status.message.trim().length > 0,
    `getStatus(): state "${status.state}" must include a non-empty message.`,
  )
}

export function primaryScopeFor(
  provider: MemoryProviderDefinition,
  projectPaths: readonly [string, string],
) {
  const scope: MemoryProviderScope = provider.scopes.includes('personal')
    ? { kind: 'personal' }
    : { kind: 'project', projectPath: projectPaths[0] }
  return scope
}

export function scopeMatches(left: MemoryProviderScope, right: MemoryProviderScope) {
  if (left.kind !== right.kind) return false
  if (left.kind === 'personal') return true
  return right.kind === 'project' && left.projectPath === right.projectPath
}

export function makeContractWriteNote(input: {
  readonly id: string
  readonly text: string
  readonly details?: string
  readonly load?: MemoryProviderWriteNote['load']
  readonly sourceSessionId?: string
  readonly step?: number
}) {
  const timestamp = BASE_TIMESTAMP + (input.step ?? 0) * TIMESTAMP_STEP_MS
  return {
    id: input.id,
    text: input.text,
    ...(input.details !== undefined ? { details: input.details } : {}),
    load: input.load ?? 'on-demand',
    ...(input.sourceSessionId !== undefined ? { sourceSessionId: input.sourceSessionId } : {}),
    createdAt: timestamp,
    updatedAt: timestamp,
    generatedBy: 'agent',
  } satisfies MemoryProviderWriteNote
}

export function defaultSearchToken(text: string) {
  const token = text
    .split(/\s+/u)
    .map((part) => part.replace(/^[^\p{L}\p{N}_-]+|[^\p{L}\p{N}_-]+$/gu, ''))
    .find((part) => part.length > 0)
  return token ?? text.trim()
}

/** The signal the suite passes where the contract says OpenWaggle always gives one; never aborted. */
export const CONTRACT_SIGNAL = new AbortController().signal
