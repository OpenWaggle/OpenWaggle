import * as Exit from 'effect/Exit'
import { describe, expect, it, vi } from 'vitest'
import { hostMainTeardown } from '../host-main-teardown'

describe('hostMainTeardown (ADR 0109)', () => {
  it.each([
    ["exits at once with the Host's code 0", 0, Exit.void, 0],
    ["exits with the Host's own code", 75, Exit.void, 75],
    ['exits with 0 when the Host named no code', undefined, Exit.void, 0],
    ['exits with 1 when it failed before it ran', undefined, Exit.fail('no shell'), 1],
  ] as const)('%s', (_label, hostExitCode, exit, expected) => {
    const exitProcess = vi.fn()
    hostMainTeardown(() => hostExitCode, exitProcess)(exit)
    expect(exitProcess).toHaveBeenCalledExactlyOnceWith(expected)
  })
})
