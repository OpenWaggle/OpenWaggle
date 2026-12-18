import { describe, expect, it } from 'vitest'
import { selectUnitTests } from '../affected-unit-tests'

const REPOSITORY = [
  '.github/workflows/ci.yml',
  'scripts/__tests__/ci-workflow.unit.test.ts',
  'scripts/__tests__/release.integration.test.ts',
  'scripts/check/__tests__/plan.unit.test.ts',
  'scripts/release.ts',
  'src/main/a.ts',
  'src/main/__tests__/a.unit.test.ts',
]
const SCRIPTS_UNIT_TESTS = [
  'scripts/__tests__/ci-workflow.unit.test.ts',
  'scripts/check/__tests__/plan.unit.test.ts',
]

describe('the unit tests a push runs', () => {
  it('runs the whole tier when there is no merge base, never nothing', () => {
    expect(selectUnitTests(undefined, REPOSITORY)).toEqual({
      kind: 'whole-tier',
      reason: 'no merge base to compare with',
    })
  })

  it('runs nothing when nothing changed', () => {
    expect(selectUnitTests([], REPOSITORY)).toEqual({ kind: 'none' })
  })

  it.each(['bun.lock', 'bunfig.toml', 'patches/node-pty@1.1.0.patch'])(
    'runs the whole tier for %s, which the module graph cannot follow',
    (file) => {
      expect(selectUnitTests(['src/main/a.ts', file], REPOSITORY)).toEqual({
        kind: 'whole-tier',
        reason: `${file} changed`,
      })
    },
  )

  it.each([
    ['TypeScript under src', ['src/main/a.ts', 'src/renderer/src/b.tsx']],
    ['TypeScript under packages', ['packages/waggle-core/src/c.ts']],
  ])('leaves %s to the module graph', (_name, changed) => {
    expect(selectUnitTests(changed, REPOSITORY)).toEqual({ kind: 'related', files: changed })
  })

  // The workflow contract tests read .github/ from disk, so no import connects them to it.
  it.each([
    ['a workflow', '.github/workflows/ci.yml'],
    ['a deleted action', '.github/actions/gone/action.yml'],
    ['a script, which some tests read as text', 'scripts/release.ts'],
    ['a doc', 'docs/release-and-versioning.md'],
    ['JSON under src', 'src/shared/data.json'],
  ])('adds every unit test under scripts for %s', (_name, file) => {
    expect(selectUnitTests(['src/main/a.ts', file], REPOSITORY)).toEqual({
      kind: 'related',
      files: ['src/main/a.ts', file, ...SCRIPTS_UNIT_TESTS],
    })
  })

  it('lists a changed scripts test once', () => {
    const changed = ['scripts/check/__tests__/plan.unit.test.ts']
    expect(selectUnitTests(changed, REPOSITORY)).toEqual({
      kind: 'related',
      files: [...changed, 'scripts/__tests__/ci-workflow.unit.test.ts'],
    })
  })
})
