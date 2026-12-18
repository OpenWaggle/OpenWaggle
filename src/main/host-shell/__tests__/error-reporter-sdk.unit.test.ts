import { describe, expect, it, vi } from 'vitest'
import { bindHostErrorReporterSdk, errorReporterSdk } from '../error-reporter-sdk'
import { HostShellUnboundError } from '../host-shell-slot'

const INPUT = {
  process: 'session-host' as const,
  release: 'openwaggle@1.0.0',
  environment: 'beta',
  homeDirectory: '/home/alice',
  temporaryDirectory: '/tmp',
  isEnabled: () => true,
  operatingSystem: { name: 'Linux', version: '6.8.0' },
  arch: 'x64',
}

describe('the error reporter SDK slot (ADR 0090)', () => {
  it('starts the SDK its process bound', async () => {
    const reporter = { captureException: vi.fn(), flush: vi.fn(async () => undefined) }
    const start = vi.fn(async () => reporter)
    bindHostErrorReporterSdk({ start })

    await expect(errorReporterSdk.start(INPUT)).resolves.toBe(reporter)
    expect(start).toHaveBeenCalledWith(INPUT)
  })

  it('refuses a binding without a start', () => {
    bindHostErrorReporterSdk(Object.create(null))
    expect(() => errorReporterSdk.start(INPUT)).toThrow(HostShellUnboundError)
  })
})
