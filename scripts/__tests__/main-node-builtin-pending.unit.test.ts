import { describe, expect, it } from 'vitest'
import { collectMainNodeBuiltinPendingViolations } from '../standards/main-node-builtin-pending'

const FIRST_FILE = 'src/main/adapters/first.ts'
const SECOND_FILE = 'src/main/second.ts'
const REPOSITORY_FILES = new Set([FIRST_FILE, SECOND_FILE])

describe('main node built-in pending list', () => {
  it('accepts sorted, unique, existing production files under src/main', () => {
    expect(
      collectMainNodeBuiltinPendingViolations(REPOSITORY_FILES, [FIRST_FILE, SECOND_FILE]),
    ).toEqual([])
  })

  it('rejects duplicate and unsorted entries', () => {
    const messages = collectMainNodeBuiltinPendingViolations(REPOSITORY_FILES, [
      SECOND_FILE,
      FIRST_FILE,
      FIRST_FILE,
    ]).map((violation) => violation.message)

    expect(messages).toEqual(
      expect.arrayContaining(['Pending files must be unique.', 'Pending files must be sorted.']),
    )
  })

  // Lint never visits a deleted file, so only this check sees its stale entry.
  it('rejects the entry of a file that no longer exists', () => {
    const violations = collectMainNodeBuiltinPendingViolations(REPOSITORY_FILES, [
      'src/main/gone.ts',
    ])

    expect(violations.map((violation) => violation.message)).toEqual([
      'Remove the entry of a file that no longer exists.',
    ])
  })

  it('rejects tests and files outside src/main', () => {
    const violations = collectMainNodeBuiltinPendingViolations(REPOSITORY_FILES, [
      'scripts/example.ts',
      'src/main/__tests__/example.unit.test.ts',
      'src/shared/example.ts',
    ])

    expect(violations).toHaveLength(3)
  })
})
