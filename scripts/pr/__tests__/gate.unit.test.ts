import { afterEach, describe, expect, it, vi } from 'vitest'
import { renderBlastRadius } from '../blast-radius'
import { runGateScripts } from '../gate'

function gate(failing?: string) {
  const ran: string[] = []
  const passed = runGateScripts((script) => {
    ran.push(script)
    return script === failing
      ? { logPath: `.tmp/pr/gate-${script}.log`, seconds: 1, passed: false, error: new Error('x') }
      : { logPath: `.tmp/pr/gate-${script}.log`, seconds: 1, passed: true }
  })
  return { ran, passed }
}

/** The bullets of the "### Verification" section that `pr:ready` publishes in the PR. */
function publishedVerification(changedPath: string) {
  const { report } = renderBlastRadius({
    changedFiles: [{ path: changedPath, status: 'M' }],
    headSha: 'a'.repeat(40),
    packageJson: {},
    range: 'a...b',
  })
  const section = report.split('### Verification').at(1) ?? ''
  return section
    .split('\n')
    .filter((line) => line.startsWith('- '))
    .map((line) => line.slice(2))
}

describe('the pr:ready gate', () => {
  afterEach(() => {
    vi.restoreAllMocks()
  })

  // The hook runs the affected unit tests on each push and CI every tier, so no test runs here.
  it('runs check, then build, and no test', () => {
    vi.spyOn(console, 'log').mockImplementation(() => undefined)
    expect(gate()).toEqual({ ran: ['check', 'build'], passed: true })
  })

  it('stops at the first script that fails', () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
    expect(gate('check')).toEqual({ ran: ['check'], passed: false })
  })

  // The PR body must not claim a command the gate did not run.
  it('publishes exactly the commands it runs', () => {
    vi.spyOn(console, 'log').mockImplementation(() => undefined)
    const commands = gate().ran.map((script) => `bun run ${script}`)
    expect(publishedVerification('README.md')).toEqual(commands)
    expect(publishedVerification('src/renderer/src/app.tsx').slice(0, commands.length)).toEqual(
      commands,
    )
  })
})
