/**
 * The check step graph: every step `bun run check` and `bun run verify` run, what each depends on,
 * and the files it reads.
 *
 * Extension point: to add a gate step, append one `CheckStep` to `STEPS` and its id to the gate
 * lists in `GATES`. The runner (`./run.ts`) handles parallelism, logs, the timing report and the
 * failure output; a step only declares its command, dependencies, inputs and how its failures read.
 */
import {
  bunScript,
  LINT_CONFIG,
  LINT_FILES,
  PACKAGE_BUILDS,
  PACKAGE_DEPENDENCY_BUILDS,
  packageBin,
  packageBuild,
  SOURCE_FILES,
  STANDARDS_IMPLEMENTATION,
  TYPESCRIPT_INPUTS,
} from './step-helpers'
import type { CheckGate, CheckStep } from './step-model'
import { EXTENSION_SDK_TYPES_STEP } from './extension-sdk-types-step'
import { NO_CHEATING_STEP } from './no-cheating-step'
import { PERF_BUDGETS_STEP } from './perf-budgets-step'
import { RENDERER_BUNDLE_STEP } from './renderer-bundle-step'
import { TEST_STEPS } from './test-steps'

export const STEPS: readonly CheckStep[] = [
  {
    id: 'commits',
    summary: 'Conventional Commits on this branch since its merge base with origin/main',
    commands: [bunScript('scripts/check-conventional-commits-local.ts')],
    inputs: [],
    findings: 'generic',
    hint: 'reword the listed commits (git rebase -i); see .agents/standards.md',
  },
  {
    id: 'typecheck',
    summary: 'bun check -b over the node, web and renderer-test projects',
    commands: [bunScript('scripts/check/typecheck.ts')],
    inputs: TYPESCRIPT_INPUTS,
    findings: 'lines',
    hint: 'bun run typecheck',
  },
  {
    id: 'installer',
    summary: 'build/installer.nsh compiles (skipped without NSIS unless REQUIRE_NSIS=1)',
    commands: [bunScript('scripts/check-installer-script.ts')],
    inputs: ['build/installer.nsh', 'scripts/check-installer-script.ts'],
    findings: 'generic',
    hint: 'bun run check:installer',
  },
  {
    id: 'contrast',
    summary: 'theme colors meet the contrast roles',
    commands: [bunScript('scripts/check-contrast.ts')],
    inputs: [
      'src/renderer/src/styles/**',
      'packages/extension-sdk/src/theme-data.ts',
      'scripts/check-contrast*.ts',
    ],
    findings: 'generic',
    hint: 'bun run check:contrast',
  },
  {
    id: 'pi-runtime',
    summary: 'Pi packages, pins, age exclusions and patches align',
    commands: [bunScript('scripts/check-pi-runtime-alignment.ts')],
    inputs: ['package.json', 'packages/pi-waggle/package.json', 'bunfig.toml', 'patches/**'],
    findings: 'generic',
    hint: 'bun run check:pi-runtime',
  },
  {
    id: 'provenance',
    summary: 'no locked version lost the npm provenance earlier versions had',
    commands: [bunScript('scripts/check-provenance-downgrade.ts')],
    inputs: ['bun.lock'],
    findings: 'generic',
    hint: 'bun run check:provenance',
  },
  {
    id: 'dependency-pins',
    summary: 'changed dependency pins are latest or have a DEPENDENCIES.md line',
    commands: [bunScript('scripts/check-dependency-pins.ts')],
    inputs: ['**/package.json', 'DEPENDENCIES.md', 'scripts/check-dependency-pins.ts'],
    findings: 'lines',
    hint: 'bump the pin or add its DEPENDENCIES.md line; bun run check:dependency-pins',
  },
  NO_CHEATING_STEP,
  {
    id: 'usage-statistics-catalog',
    summary: 'the generated usage statistics catalog is current',
    commands: [bunScript('scripts/generate-usage-statistics-catalog.ts', '--check')],
    inputs: ['src/shared/usage-statistics/**', 'src/shared/constants/mcp.ts'],
    findings: 'generic',
    hint: 'bun run usage-statistics-catalog:generate',
  },
  EXTENSION_SDK_TYPES_STEP,
  packageBuild('waggle-core'),
  packageBuild('extension-sdk', [], { pruneDeclarations: true }),
  packageBuild('pi-waggle', ['waggle-core']),
  packageBuild('extension-react', ['extension-sdk']),
  {
    id: 'format',
    summary: 'oxfmt --list-different (.oxfmtrc.json decides the files)',
    commands: [bunScript('scripts/lint.ts', '--format-only')],
    inputs: [SOURCE_FILES, '.oxfmtrc.json'],
    changedFiles: {
      files: [SOURCE_FILES],
      fullRunOn: ['.oxfmtrc.json'],
      command: (files) => bunScript('scripts/lint.ts', '--format-only', ...files),
    },
    findings: 'lines',
    hint: 'bun run format',
  },
  {
    id: 'lint',
    summary: 'type-aware lint of oxlint.config.mts through the pinned bun lint canary',
    commands: [bunScript('scripts/lint.ts', '--lint-only')],
    dependsOn: PACKAGE_DEPENDENCY_BUILDS,
    inputs: [...LINT_FILES, ...LINT_CONFIG],
    changedFiles: {
      files: LINT_FILES,
      fullRunOn: LINT_CONFIG,
      command: (files) => bunScript('scripts/lint.ts', '--lint-only', ...files),
    },
    findings: 'lines',
    hint: 'fix the code (inline suppressions are banned); bun run lint:fix applies autofixes',
  },
  {
    id: 'repository-standards',
    summary: 'repository standards (scripts/check-repository-standards.ts)',
    commands: [bunScript('scripts/check-repository-standards.ts')],
    inputs: ['**'],
    changedFiles: {
      files: ['**'],
      fullRunOn: STANDARDS_IMPLEMENTATION,
      command: (files) => bunScript('scripts/check-repository-standards.ts', ...files),
    },
    findings: 'lines',
    hint: 'bun run check:repository-standards; each message names the rule to follow',
  },
  {
    id: 'react-compiler',
    summary: 'chat and composer components compile with the React Compiler',
    commands: [bunScript('scripts/check-react-compiler.ts')],
    inputs: ['src/renderer/src/**'],
    findings: 'generic',
    hint: 'bun run check:react-compiler',
  },
  {
    id: 'fallow',
    summary: 'fallow dead code and duplication: zero findings',
    commands: [
      [
        ...packageBin('fallow', 'fallow'),
        'dead-code',
        '--fail-on-issues',
        '--quiet',
        '--format',
        'compact',
      ],
      [
        ...packageBin('fallow', 'fallow'),
        '--only',
        'dupes',
        '--fail-on-issues',
        '--quiet',
        '--format',
        'compact',
      ],
    ],
    dependsOn: PACKAGE_DEPENDENCY_BUILDS,
    inputs: [SOURCE_FILES, '.fallowrc.jsonc', 'package.json'],
    findings: 'lines',
    hint: 'fix it in code, or add a reasoned .fallowrc.jsonc entry (no suppression comments); bun run check:fallow',
  },
  {
    id: 'react-doctor',
    summary: 'React Doctor: no warnings or errors',
    commands: [
      [
        ...packageBin('react-doctor', 'react-doctor'),
        '.',
        '--no-score',
        '--no-supply-chain',
        '--blocking',
        'warning',
        '-y',
      ],
    ],
    inputs: ['src/renderer/src/**', 'packages/extension-react/src/**', 'doctor.config.ts'],
    findings: 'generic',
    hint: 'fix it in code, or add a reasoned doctor.config.ts entry; bun run check:react-doctor',
  },
  {
    id: 'waggle-dead-code',
    summary: 'no production-unused Waggle code (fallow)',
    commands: [bunScript('scripts/check-waggle-dead-code.ts')],
    dependsOn: PACKAGE_DEPENDENCY_BUILDS,
    inputs: ['src/**', 'packages/*/src/**', '.fallowrc.jsonc'],
    findings: 'generic',
    hint: 'bun run check:waggle-dead-code',
  },
  RENDERER_BUNDLE_STEP,
  PERF_BUDGETS_STEP,
  {
    id: 'pi-main-bundle-smoke',
    summary: 'Pi bundled into the main chunk runs under Node and Electron as Node',
    commands: [bunScript('scripts/pi-main-bundle-smoke.ts')],
    inputs: ['src/main/**', 'packages/pi-waggle/src/**', 'scripts/support/**'],
    findings: 'generic',
    hint: 'bun run pi-main-bundle:smoke',
  },
  {
    id: 'package-release-validate',
    summary: 'package release configuration and workflows',
    commands: [bunScript('scripts/package-release-validator.ts')],
    inputs: ['release-please-config.json', '.release-please-manifest.json', '.github/**'],
    findings: 'generic',
    hint: 'bun run package-release:validate',
  },
  {
    id: 'api-snapshots',
    summary: 'published package APIs match their committed snapshots',
    commands: [bunScript('scripts/package-api-snapshots.ts', '--check')],
    dependsOn: PACKAGE_BUILDS,
    inputs: ['packages/**', 'scripts/api-snapshots/**'],
    findings: 'generic',
    hint: 'bun run api:snapshot:update if the API change is intended',
  },
  {
    id: 'package-docs',
    summary: 'generated package documentation is current',
    commands: [bunScript('scripts/package-documentation.ts', '--check')],
    inputs: ['packages/**', 'website/src/content/docs/**'],
    findings: 'generic',
    hint: 'bun run package-docs:update',
  },
  {
    id: 'package-smoke',
    summary: 'packed packages install and run in npm, pnpm and bun consumer projects',
    commands: [bunScript('scripts/package-smoke.ts', '--prebuilt')],
    dependsOn: PACKAGE_BUILDS,
    inputs: ['packages/**', 'scripts/package-smoke*.ts'],
    findings: 'generic',
    hint: 'bun run package:smoke',
  },
  ...TEST_STEPS,
]

const STATIC_STEPS = [
  'typecheck',
  'installer',
  'contrast',
  'pi-runtime',
  'provenance',
  'dependency-pins',
  'no-cheating',
  'usage-statistics-catalog',
  'extension-sdk-types',
  'format',
  'lint',
  'repository-standards',
  'react-compiler',
  'fallow',
  'react-doctor',
  'waggle-dead-code',
  'renderer-bundle',
  'perf-budgets',
  'pi-main-bundle-smoke',
  'package-release-validate',
  'api-snapshots',
  'package-docs',
  'package-smoke',
  'coverage-uniqueness',
]

const FAST_STEPS = ['typecheck', 'format', 'lint', 'repository-standards', 'no-cheating']

export const GATES: readonly CheckGate[] = [
  { id: 'check', summary: 'full static verification (CI Typecheck & Lint)', steps: STATIC_STEPS },
  {
    id: 'verify',
    summary:
      'pre-push: commit policy, typecheck, format, lint, standards, no-cheating, affected unit tests',
    steps: ['commits', ...FAST_STEPS, 'test-unit-affected'],
  },
]
