import { afterEach, describe, expect, it, vi } from 'vitest'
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
})
