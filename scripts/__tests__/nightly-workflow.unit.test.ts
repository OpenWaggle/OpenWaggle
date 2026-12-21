import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'

const PROJECT_ROOT = process.cwd()
const WORKFLOW = fs.readFileSync(path.join(PROJECT_ROOT, '.github/workflows/nightly.yml'), 'utf8')

describe('nightly packaged canary workflow', () => {
  it('is non-gating: schedule + workflow_dispatch triggers, read-only permissions, never publishes', () => {
    expect(WORKFLOW).toMatch(/^on:\n {2}schedule:/mu)
    expect(WORKFLOW).toContain('workflow_dispatch:')
    expect(WORKFLOW).toContain('permissions:\n  contents: read')
    expect(WORKFLOW).not.toContain('--publish always')
    expect(WORKFLOW).not.toContain('id-token')
  })

  it('builds, packages, and smokes on all three OSes', () => {
    for (const label of ['label: macOS', 'label: Linux', 'label: Windows']) {
      expect(WORKFLOW).toContain(label)
    }
    expect(WORKFLOW).toContain('run: bun run build')
    expect(WORKFLOW).toContain('bunx electron-builder ${{ matrix.build_flags }}')
    expect(WORKFLOW).toContain('run: bun run packaged-app:smoke')
    expect(WORKFLOW).toContain('CSC_IDENTITY_AUTO_DISCOVERY: false')
    // Package a real release identity, not the dev fallback.
    expect(WORKFLOW).toContain('OPENWAGGLE_RELEASE_CHANNEL: stable')
  })

  it('installs, exercises, and uninstalls the Windows artifact before release day', () => {
    expect(WORKFLOW).toContain('- name: Verify Windows installer')
    expect(WORKFLOW).toContain("if: matrix.label == 'Windows'")
    expect(WORKFLOW).toContain('bun scripts/verify-windows-installer.ts "$installerPath"')
  })

  it('builds, floor-checks, and smokes the standalone Linux x64 Host tarball on Ubuntu 22.04', () => {
    const buildIdx = WORKFLOW.indexOf('- name: Build standalone Linux x64 Host tarball')
    const floorIdx = WORKFLOW.indexOf(
      '- name: Check standalone Linux x64 Host native platform floor',
    )
    const smokeIdx = WORKFLOW.indexOf('- name: Smoke standalone Linux x64 Host tarball')
    expect(buildIdx).toBeGreaterThan(0)
    expect(floorIdx).toBeGreaterThan(buildIdx)
    expect(smokeIdx).toBeGreaterThan(floorIdx)
    expect(WORKFLOW).toContain(
      'bun scripts/build-standalone-host.ts --arch x64 --out .tmp/standalone-host',
    )
    expect(WORKFLOW).toContain(
      'bun scripts/check-native-platform-floor.ts .tmp/standalone-host/openwaggle-host-*.tar.gz',
    )
    expect(WORKFLOW).toContain(
      'bun scripts/standalone-tarball-smoke.ts .tmp/standalone-host/openwaggle-host-*.tar.gz --expect-channel stable',
    )
  })

  it('checks the native platform floor after packaging, on the release build hosts', () => {
    const packaging = WORKFLOW.indexOf('- name: Package installers')
    const guard = WORKFLOW.indexOf('- name: Check native platform floor')
    const smoke = WORKFLOW.indexOf('- name: Smoke packaged runtime')
    expect(guard).toBeGreaterThan(packaging)
    expect(smoke).toBeGreaterThan(guard)
    expect(WORKFLOW).toContain('run: bun scripts/check-native-platform-floor.ts')
    expect(WORKFLOW).toMatch(/- label: Linux\n(?:\s+#.*\n)*\s+runner: ubuntu-22\.04\n/u)
  })

  it('pins every third-party action to a commit SHA, like the other workflows', () => {
    const actionUses = [...WORKFLOW.matchAll(/uses:\s*(\S+)/gu)].flatMap((match) => match[1] ?? [])
    expect(actionUses.length).toBeGreaterThan(0)
    for (const use of actionUses) {
      // Local composite actions are path refs; third-party actions must be SHA-pinned.
      if (use.startsWith('./')) continue
      expect(use).toMatch(/@[0-9a-f]{40}$/u)
    }
  })

  it('checks the syntax budget after packaging and reruns it once before failing', () => {
    const packaging = WORKFLOW.indexOf('- name: Package installers')
    const smoke = WORKFLOW.indexOf('- name: Smoke packaged runtime')
    const benchmark = WORKFLOW.indexOf('- name: Check syntax performance budgets')
    expect(packaging).toBeGreaterThan(0)
    expect(smoke).toBeGreaterThan(packaging)
    expect(benchmark).toBeGreaterThan(smoke)
    // A packaging or smoke failure must not also hide that night's benchmark signal.
    // It still needs the installed dependencies, so a failed install skips it.
    expect(WORKFLOW).toContain(
      "if: ${{ !cancelled() && matrix.syntax_budget && steps.install.outcome == 'success' }}",
    )
    expect(WORKFLOW).toMatch(/- name: Install dependencies\n\s+id: install\n/u)
    expect(WORKFLOW).toMatch(
      /if bun run benchmark:syntax; then\n\s+exit 0\n\s+fi\n\s+echo "::warning::[^"]+"\n\s+bun run benchmark:syntax\n/u,
    )
    expect(WORKFLOW).toContain(
      'SYNTAX_BENCHMARK_PROFILE: performance/syntax-budgets/macos-arm64-github-hosted.json',
    )
  })

  // Regression: on Bun (JavaScriptCore) the cold 16 KiB p95 exceeded the hosted budget the
  // V8-based app meets, so the benchmark measured the runtime instead of the highlighter.
  it('runs the syntax benchmark on Node.js, the engine the app highlights on', () => {
    const packageJson: unknown = JSON.parse(
      fs.readFileSync(path.join(PROJECT_ROOT, 'package.json'), 'utf8'),
    )
    expect(packageJson).toMatchObject({
      scripts: {
        'benchmark:syntax':
          'bun scripts/node-script-bundle.ts --run scripts/benchmarks/syntax-highlighting.ts --check',
      },
    })
  })

  it('runs the unit tier west of UTC, opposite the zone every config pins', () => {
    const job = WORKFLOW.slice(
      WORKFLOW.indexOf('  unit-west-of-utc:'),
      WORKFLOW.indexOf('  packaged-canary:'),
    )
    expect(job).toContain('OPENWAGGLE_TEST_TIME_ZONE: America/Adak')
    expect(job).toContain('run: bun run test:unit')
    expect(job).toContain('runs-on: ubuntu-latest')
  })

  it('pins the west-of-UTC job to the same action versions as the packaged canary', () => {
    const start = WORKFLOW.indexOf('  unit-west-of-utc:')
    const canary = WORKFLOW.indexOf('  packaged-canary:')
    const pins = (text: string) =>
      [...text.matchAll(/uses:\s*([\w-]+\/[\w-]+)@([0-9a-f]{40})/gu)]
        .map((match) => `${match[1]}@${match[2]}`)
        .sort()
    const westPins = pins(WORKFLOW.slice(start, canary))
    const canaryPins = new Set(pins(WORKFLOW.slice(canary)))
    expect(westPins.length).toBeGreaterThan(0)
    for (const pin of westPins) expect(canaryPins).toContain(pin)
  })

  it('builds the coverage-uniqueness index in shards and publishes it under the name advise reads', () => {
    const advise = fs.readFileSync(
      path.join(PROJECT_ROOT, 'scripts/coverage-uniqueness.ts'),
      'utf8',
    )
    expect(WORKFLOW).toContain('shard: [1, 2, 3, 4]')
    expect(WORKFLOW).toContain('index --shard ${{ matrix.shard }}/4')
    expect(WORKFLOW).toContain('needs: coverage-uniqueness-shard')
    expect(WORKFLOW).toContain('name: coverage-uniqueness-index')
    expect(advise).toContain("const INDEX_ARTIFACT = 'coverage-uniqueness-index'")
  })

  // Regression: the merge ran with no install and failed on `Cannot find module 'effect/ParseResult'`.
  it('installs the dependencies before it merges the coverage-uniqueness shards', () => {
    const job = WORKFLOW.slice(WORKFLOW.indexOf('  coverage-uniqueness-index:'))
    const install = job.indexOf('uses: ./.github/actions/bun-install')
    expect(install).toBeGreaterThan(0)
    expect(job.indexOf('bun scripts/coverage-uniqueness.ts merge')).toBeGreaterThan(install)
  })
})
