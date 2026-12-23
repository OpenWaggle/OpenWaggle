/**
 * The steps that run tests: the advisory `coverage-uniqueness` step, which names a test file this
 * branch adds that covers nothing the nightly index has no other test covering (.agents/standards.md,
 * Testing) and fails nothing (`scripts/coverage-uniqueness.ts`, `test-advisory.yml`), and the unit
 * tests affected by the branch's changes, with the native modules they load.
 */
import { bunRuntimeScript, bunScript } from './step-helpers'
import type { CheckStep } from './step-model'

export const TEST_STEPS: readonly CheckStep[] = [
  {
    id: 'coverage-uniqueness',
    summary: 'advisory, fails nothing: a new test file that covers nothing the nightly index lacks',
    commands: [bunScript('scripts/coverage-uniqueness.ts', 'advise')],
    inputs: [
      '**/*.test.ts',
      '**/*.test.tsx',
      'scripts/coverage-uniqueness.ts',
      'scripts/coverage-uniqueness/**',
    ],
    findings: 'lines',
    hint: 'zero unique coverage is a candidate, not a verdict: see Testing in .agents/standards.md',
    advisory: true,
  },
  {
    id: 'native-node',
    summary: 'native modules built for Node (cached)',
    commands: [bunScript('scripts/rebuild-native-deps.ts', 'node')],
    inputs: ['bun.lock'],
    findings: 'generic',
    hint: 'bun run prepare:native:node',
  },
  {
    id: 'test-unit-affected',
    summary: 'unit tests affected by the changes since the merge base with origin/main',
    commands: [bunRuntimeScript('scripts/check/affected-unit-tests.ts')],
    dependsOn: ['native-node'],
    // Any file can change which tests run, and so can the merge base, which is no file: the step
    // must never be cached.
    inputs: ['**'],
    findings: 'vitest',
    hint: 'fix the code; optionally rerun the one failing file: bun run test:unit:raw <file> --maxWorkers=1',
  },
]
