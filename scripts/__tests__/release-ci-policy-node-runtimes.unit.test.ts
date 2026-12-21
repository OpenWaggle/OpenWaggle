import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { validateReleaseCiPolicy } from '../release-ci-policy'

const ACTION_SETUP_NODE = 'actions/setup-node@48b55a011bda9f5d6aeb4c2d9c7362e8dae4041e # v6'
const NODE_26_SETUP = `      - uses: ${ACTION_SETUP_NODE}
        with:
          node-version: 26.15.0
          package-manager-cache: false

`
const HOST_NODE_SMOKE = 'bun scripts/host-node-smoke.ts "$(command -v node)"'

const workflow = readFileSync('.github/workflows/ci.yml', 'utf8')

/** `text` without the `occurrence`th (0-based) `part`. */
function withoutOccurrence(text: string, part: string, occurrence: number) {
  const pieces = text.split(part)
  return pieces.slice(0, occurrence + 1).join(part) + pieces.slice(occurrence + 1).join(part)
}

function jobBlock(jobKey: string) {
  const start = workflow.indexOf(`  ${jobKey}:\n`)
  const end = workflow.indexOf('\n  test-', start + jobKey.length + 3)
  return workflow.slice(start, end)
}

const HOST_NODE_26_TESTS_STEP =
  "      - name: Session Host's tests on Node.js 26\n        run: bun run prepare:native:node && bun scripts/host-node-26-tests.ts\n\n"

// The desktop app runs the Session Host on Electron's Node.js 24. Until it moves to Electron 46,
// whose Node is 26, only the Host's own tests and its smoke run on Node.js 26 too (ADR 0090).
describe('release CI policy: the Node.js runtimes of the test jobs', () => {
  it("runs the tiers on Node.js 24.23.0 and only the Host's tests and smoke on 26.15.0", () => {
    expect(validateReleaseCiPolicy(workflow)).toEqual([])
    expect(workflow).not.toContain('node-version: 24.14.0')
    expect(workflow).toContain('node-version: 24.23.0')
    expect(workflow).toContain('node-version: 22.19.0')
    expect(workflow.split(NODE_26_SETUP)).toHaveLength(2)
    expect(jobBlock('test-unit')).toContain(NODE_26_SETUP)
    expect(jobBlock('test-unit')).toContain(HOST_NODE_26_TESTS_STEP)
    for (const jobKey of ['test-node-integration-1', 'test-node-integration-2']) {
      expect(jobBlock(jobKey)).not.toContain('26.15.0')
    }
    // Once per Node.js line, both in Unit Tests, which builds the entry once.
    expect(workflow.split(HOST_NODE_SMOKE)).toHaveLength(3)
    expect(jobBlock('test-unit').split(HOST_NODE_SMOKE)).toHaveLength(3)
    expect(jobBlock('test-unit')).toContain(
      `bunx electron-vite build --logLevel warn && ${HOST_NODE_SMOKE}`,
    )
  })

  it('rejects Unit Tests without its Node.js 26 setup', () => {
    expect(validateReleaseCiPolicy(withoutOccurrence(workflow, NODE_26_SETUP, 0))).toContain(
      `CI job Unit Tests must use ${ACTION_SETUP_NODE} exactly 2 times.`,
    )
  })

  it('rejects a Node Integration half that runs its shard on Node.js 26 as well', () => {
    const shard =
      '      - run: bun run prepare:native:node && bun run test:node-runtime:integration:raw --shard=1/2\n'
    expect(workflow.split(shard)).toHaveLength(2)

    expect(
      validateReleaseCiPolicy(
        workflow.replace(
          shard,
          `${shard}\n${NODE_26_SETUP}      - name: Integration tests of the main process on Node.js 26\n        run: bun run prepare:native:node && bun run test:node-runtime:integration:raw --shard=1/2\n`,
        ),
      ),
    ).not.toEqual([])
  })

  it.each([
    [HOST_NODE_26_TESTS_STEP, 'Unit Tests'],
    [
      `      - name: Session Host's Node entry on Node.js 26\n        run: ${HOST_NODE_SMOKE}\n\n`,
      'Unit Tests',
    ],
  ])('rejects a job that sets up Node.js 26 but drops its run: %s', (step, job) => {
    expect(workflow.split(step)).toHaveLength(2)

    expect(validateReleaseCiPolicy(workflow.replace(step, ''))).toContain(
      `CI job ${job} steps must match the fail-closed required sequence.`,
    )
  })

  it("rejects a Unit Tests job that stops smoking the Host's Node entry on Node.js 24", () => {
    const withoutSmoke = workflow.replace(
      `bunx electron-vite build --logLevel warn && ${HOST_NODE_SMOKE}`,
      'bunx electron-vite build --logLevel warn',
    )

    expect(validateReleaseCiPolicy(withoutSmoke)).not.toEqual([])
  })

  it("rejects a Unit Tests job that stops smoking the Host's Node entry on Electron as Node.js", () => {
    const step = `      - name: Session Host's Node entry on Electron as Node.js\n        run: bun scripts/host-node-smoke.ts --electron-as-node\n\n`
    expect(jobBlock('test-unit').split(step)).toHaveLength(2)

    expect(validateReleaseCiPolicy(workflow.replace(step, ''))).toContain(
      'CI job Unit Tests steps must match the fail-closed required sequence.',
    )
  })

  it.each([
    '      - name: Standalone Linux x64 Host tarball\n        run: bun run docs:generate && bun scripts/build-standalone-host.ts --arch x64 --out .tmp/standalone-host\n\n',
    '      - name: Check standalone Linux x64 Host native platform floor\n        run: bun scripts/check-native-platform-floor.ts .tmp/standalone-host/openwaggle-host-*.tar.gz\n\n',
    '      - name: Smoke standalone Linux x64 Host tarball\n        run: bun scripts/standalone-tarball-smoke.ts .tmp/standalone-host/openwaggle-host-*.tar.gz --expect-channel dev\n',
  ])('rejects a Unit Tests job that drops standalone Linux Host tarball step: %s', (step) => {
    expect(jobBlock('test-unit').split(step)).toHaveLength(2)
    expect(validateReleaseCiPolicy(workflow.replace(step, ''))).toContain(
      'CI job Unit Tests steps must match the fail-closed required sequence.',
    )
  })

  it('runs Unit Tests on ubuntu-22.04 so its Host tarball matches the glibc 2.35 floor', () => {
    expect(jobBlock('test-unit')).toContain('runs-on: ubuntu-22.04')
    expect(
      validateReleaseCiPolicy(workflow.replace('runs-on: ubuntu-22.04', 'runs-on: ubuntu-latest')),
    ).toContain(
      'CI job Unit Tests must keep the exact blocking job contract: name, ubuntu-22.04 runner, and steps only.',
    )
  })

  it('rejects a second Node.js setup in a job that runs on one', () => {
    const doubled = workflow.replace(
      '      - run: bun run prepare:native:node && bun run test:mcp:conformance',
      `${NODE_26_SETUP}      - run: bun run prepare:native:node && bun run test:mcp:conformance`,
    )

    expect(validateReleaseCiPolicy(doubled)).toContain(
      `CI job MCP Conformance must use ${ACTION_SETUP_NODE} exactly once.`,
    )
  })
})
