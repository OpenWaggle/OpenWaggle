import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { validateReleaseCiPolicy } from '../release-ci-policy'

const compliantWorkflow = readFileSync('.github/workflows/ci.yml', 'utf8')
const INTEGRATION_JOBS = [
  'test-integration-component',
  'test-integration-2',
  'test-node-integration-1',
  'test-node-integration-2',
] as const

/** `text` without each occurrence of `part` in turn. */
function withoutEach(text: string, part: string) {
  const pieces = text.split(part)
  return pieces
    .slice(1)
    .map((_, dropped) =>
      pieces
        .map((piece, index) =>
          index === dropped || index === pieces.length - 1 ? piece : piece + part,
        )
        .join(''),
    )
}

describe('release CI policy for the test jobs', () => {
  it('rejects a Linux test job that stops fetching the Electron binary up front', () => {
    const electronInput = "        with:\n          electron-binary: 'true'\n"
    // Typecheck & Lint, Unit Tests and both halves of the Bun integration tests.
    const weakened = withoutEach(compliantWorkflow, electronInput)
    expect(weakened).toHaveLength(4)
    for (const workflow of weakened) expect(validateReleaseCiPolicy(workflow)).not.toEqual([])
  })

  it.each([
    '            sudo chown root -- "$insecure_path"\n',
    '            sudo chmod go-w -- "$insecure_path"\n',
    "          /bin/zsh -f -c 'autoload -Uz compaudit; compaudit'\n",
  ])('requires secure completion directories and a successful final audit: %s', (command) => {
    // Both halves of the Bun integration tests and both halves of the Node.js ones install zsh.
    const weakened = withoutEach(compliantWorkflow, command)
    expect(weakened).toHaveLength(4)
    for (const workflow of weakened) expect(validateReleaseCiPolicy(workflow)).not.toEqual([])
    expect(validateReleaseCiPolicy(compliantWorkflow.replaceAll(command, ''))).not.toEqual([])
  })

  it('rejects removal of the real zsh dependency from any integration job', () => {
    const installCommand = '            if sudo apt-get install --yes zsh; then break; fi\n'
    const positions = [
      ...compliantWorkflow.matchAll(/ {12}if sudo apt-get install --yes zsh; then break; fi\n/gu),
    ]
    expect(positions).toHaveLength(INTEGRATION_JOBS.length)
    for (const match of positions) {
      const index = match.index
      const withoutShell =
        compliantWorkflow.slice(0, index) + compliantWorkflow.slice(index + installCommand.length)
      expect(validateReleaseCiPolicy(withoutShell)).not.toEqual([])
    }
  })

  it('gives both halves of each integration tier the same timeout', () => {
    // Before the tiers ran as halves, the slowest runner CPU took 13 minutes of Node.js tests
    // (779 s) plus setup, and 20 minutes left too little headroom. A Node.js half runs on
    // Node.js 24 and then on 26, which takes about as long as the whole tier on one Node.js.
    const timeoutOf = (jobKey: string) => {
      const block = compliantWorkflow.slice(compliantWorkflow.indexOf(`  ${jobKey}:\n`))
      return /^ {4}timeout-minutes: (\d+)$/mu.exec(block)?.[1]
    }
    expect(INTEGRATION_JOBS.map(timeoutOf)).toEqual(['25', '25', '35', '35'])
  })

  it('requires the Node.js integration tests in jobs of their own', () => {
    const nodeJobStart = compliantWorkflow.indexOf('  test-node-integration-1:\n')
    const nodeJobEnd = compliantWorkflow.indexOf('  test-mcp-conformance:\n')
    expect(nodeJobStart).toBeGreaterThan(0)
    expect(nodeJobEnd).toBeGreaterThan(nodeJobStart)
    // The layout before the first split: the Node.js run was the last step of the Bun integration
    // job, which took 16 to 26 minutes on a 4-vCPU runner and passed its 25-minute timeout.
    const oneJob = `${compliantWorkflow.slice(0, nodeJobStart).trimEnd()}

      - name: Integration tests of the main process on Node.js
        run: bun run test:node-runtime:integration:raw

${compliantWorkflow.slice(nodeJobEnd)}`

    const violations = validateReleaseCiPolicy(oneJob)
    expect(violations).toContain(
      'CI job Integration Tests (2/2) steps must match the fail-closed required sequence.',
    )
    expect(violations).toContainEqual(
      expect.stringContaining('Node Integration Tests (1/2), Node Integration Tests (2/2), MCP'),
    )
  })

  it.each([
    ['bun run test:integration --shard=2/2', 'Integration Tests (2/2)', 1],
    [
      'bun run prepare:native:node && bun run test:node-runtime:integration:raw --shard=2/2',
      'Node Integration Tests (2/2)',
      // On Node.js 24, then on Node.js 26.
      2,
    ],
  ])('rejects a second half that runs the first half again: %s', (command, job, runs) => {
    // Two jobs on the same half would pass while half the files never ran.
    const pieces = compliantWorkflow.split(command)
    expect(pieces).toHaveLength(runs + 1)
    for (let run = 1; run <= runs; run += 1) {
      const sameHalfTwice = [
        pieces.slice(0, run).join(command),
        pieces.slice(run).join(command),
      ].join(command.replace('2/2', '1/2'))

      expect(validateReleaseCiPolicy(sameHalfTwice)).toContain(
        `CI job ${job} steps must match the fail-closed required sequence.`,
      )
    }
  })

  it('rejects an integration job that runs every file again instead of its half', () => {
    const whole = compliantWorkflow.replace(
      'bun run test:integration --shard=1/2 && bun run test:component',
      'bun run test:integration && bun run test:component',
    )

    expect(validateReleaseCiPolicy(whole)).toContain(
      'CI job Integration & Component Tests must run bun run test:integration --shard=1/2 && bun run test:component as an exact, fail-closed step.',
    )
  })
})
