import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { validateReleaseCiPolicy } from '../release-ci-policy'

const ACTION_SETUP_NODE = 'actions/setup-node@48b55a011bda9f5d6aeb4c2d9c7362e8dae4041e # v6'
const NODE_26_SETUP = `      - uses: ${ACTION_SETUP_NODE}
        with:
          node-version: 26.15.0
          package-manager-cache: false

`

const workflow = readFileSync('.github/workflows/ci.yml', 'utf8')

// The Session Host runs on Electron's Node.js 24 and on the Node.js 26 a user installs (ADR 0084).
describe('release CI policy: the Node.js runtimes of the test jobs', () => {
  it('runs the Node tiers on Node.js 24.22.3, then 26.15.0, and smokes the Host on each', () => {
    expect(validateReleaseCiPolicy(workflow)).toEqual([])
    expect(workflow).not.toContain('node-version: 24.14.0')
    expect(workflow.split(NODE_26_SETUP)).toHaveLength(3)
    expect(workflow.split('bun scripts/host-node-smoke.ts "$(command -v node)"')).toHaveLength(3)
    expect(workflow).toContain('node-version: 22.19.0')
  })

  it('rejects a test job that drops its Node.js 26 run', () => {
    expect(validateReleaseCiPolicy(workflow.replace(NODE_26_SETUP, ''))).toContain(
      `CI job Unit Tests must use ${ACTION_SETUP_NODE} exactly 2 times.`,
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
