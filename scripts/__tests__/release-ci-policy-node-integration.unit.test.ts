import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { validateReleaseCiPolicy } from '../release-ci-policy'

const compliantWorkflow = readFileSync('.github/workflows/ci.yml', 'utf8')

describe('release CI policy for the Node.js integration tests', () => {
  it('rejects removal of the real zsh dependency from either Linux test job', () => {
    const installCommand = '            if sudo apt-get install --yes zsh; then break; fi\n'
    const positions = [
      ...compliantWorkflow.matchAll(/ {12}if sudo apt-get install --yes zsh; then break; fi\n/gu),
    ]
    expect(positions).toHaveLength(2)
    for (const match of positions) {
      const index = match.index
      const withoutShell =
        compliantWorkflow.slice(0, index) + compliantWorkflow.slice(index + installCommand.length)
      expect(validateReleaseCiPolicy(withoutShell)).not.toEqual([])
    }
  })

  it('gives Node Integration Tests the timeout of Integration & Component Tests', () => {
    // The slowest runner CPU took 13 minutes of Node.js tests (779 s) plus setup: 20 left too
    // little headroom.
    const timeoutOf = (jobKey: string) => {
      const block = compliantWorkflow.slice(compliantWorkflow.indexOf(`  ${jobKey}:\n`))
      return /^ {4}timeout-minutes: (\d+)$/mu.exec(block)?.[1]
    }
    expect(timeoutOf('test-integration-component')).toBe('25')
    expect(timeoutOf('test-node-integration')).toBe('25')
  })

  it('requires the Node.js integration tests in a job of their own', () => {
    const nodeJobStart = compliantWorkflow.indexOf('  test-node-integration:\n')
    const nodeJobEnd = compliantWorkflow.indexOf('  test-mcp-conformance:\n')
    expect(nodeJobStart).toBeGreaterThan(0)
    expect(nodeJobEnd).toBeGreaterThan(nodeJobStart)
    // The layout before the split: the Node.js run was the last step of Integration & Component
    // Tests, which took 16 to 26 minutes on a 4-vCPU runner and passed its 25-minute timeout.
    const oneJob = `${compliantWorkflow.slice(0, nodeJobStart).trimEnd()}

      - name: Integration tests of the main process on Node.js
        run: bun run test:node-runtime:integration:raw

${compliantWorkflow.slice(nodeJobEnd)}`

    const violations = validateReleaseCiPolicy(oneJob)
    expect(violations).toContain(
      'CI job Integration & Component Tests steps must match the fail-closed required sequence.',
    )
    expect(violations).toContainEqual(expect.stringContaining('Node Integration Tests, MCP'))
  })
})
