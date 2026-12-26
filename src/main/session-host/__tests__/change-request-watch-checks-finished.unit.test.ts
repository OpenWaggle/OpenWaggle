import type { ChangeRequestOutcome } from '@shared/types/change-request-driver'
import type { ChangeRequestCheck, ChangeRequestChecks } from '@shared/types/change-request-hosted'
import { describe, expect, it, vi } from 'vitest'
import { watchChecksFinished } from '../change-request-watch-checks-finished'

const IDENTITY = {
  provider: 'tanstack-source' as const,
  host: 'source.tanstack.com',
  owner: 'acme',
  repository: 'app',
  number: 3,
  url: 'https://source.tanstack.com/@acme/app/pull/3',
}

function check(status: ChangeRequestCheck['status']) {
  const value: ChangeRequestCheck = { id: status, name: status, status, url: null }
  return value
}

function reading(value: Partial<ChangeRequestChecks>) {
  const checks: ChangeRequestChecks = { headCommit: 'h1', state: 'passing', checks: [], ...value }
  return vi.fn(async () => ({ ok: true as const, value: checks }))
}

describe('whether a watch until checks has anything to wait for', () => {
  it('reads the checks of the request the watch names', async () => {
    const checks = reading({ checks: [check('passed'), check('failed')] })

    await expect(watchChecksFinished({ checks })(IDENTITY)).resolves.toBe(true)
    expect(checks).toHaveBeenCalledWith({
      repository: {
        provider: 'tanstack-source',
        host: 'source.tanstack.com',
        owner: 'acme',
        repository: 'app',
      },
      number: 3,
    })
  })

  it('waits for a check still running, a head without checks, or a push not yet listed', async () => {
    const pending = reading({ checks: [check('passed'), check('pending')] })
    const none = reading({ checks: [] })
    const pushed = reading({ branchCommit: 'h2', checks: [check('passed')] })

    await expect(watchChecksFinished({ checks: pending })(IDENTITY)).resolves.toBe(false)
    await expect(watchChecksFinished({ checks: none })(IDENTITY)).resolves.toBe(false)
    await expect(watchChecksFinished({ checks: pushed })(IDENTITY)).resolves.toBe(false)
  })

  it('cannot tell when the host could not be read', async () => {
    const failure: ChangeRequestOutcome<ChangeRequestChecks> = {
      ok: false,
      code: 'unknown',
      message: 'The host did not answer.',
    }
    const checks = vi.fn(async () => failure)

    await expect(watchChecksFinished({ checks })(IDENTITY)).resolves.toBeNull()
  })
})
