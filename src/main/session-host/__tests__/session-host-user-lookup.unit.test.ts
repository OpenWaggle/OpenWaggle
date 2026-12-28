import type { UserLookupResult } from '@shared/domain/stale-session-host'
import { describe, expect, it, vi } from 'vitest'
import {
  HOST_USER_LOOKUP_RETRY_PAUSE_MS,
  lookUpHostUser,
  lookUpOwnUser,
  type UserLookupDependencies,
} from '../session-host-user-lookup'

function dependencies(answers: UserLookupResult[], platform: NodeJS.Platform = 'darwin') {
  const lookUp = vi.fn(async () => answers.shift() ?? 'unknown')
  const wait = vi.fn(async () => undefined)
  return { platform, userId: 501, lookUp, wait } satisfies UserLookupDependencies
}

describe('Session Host user lookup (ADR 0110)', () => {
  it('looks once for the asking client', async () => {
    const own = dependencies(['failed', 'ok'])
    await expect(lookUpOwnUser(own)).resolves.toBe('failed')
    expect(own.lookUp).toHaveBeenCalledOnce()
    expect(own.lookUp).toHaveBeenCalledWith(501)
  })

  it('answers unknown off macOS without running anything', async () => {
    const linux = dependencies(['failed'], 'linux')
    await expect(lookUpHostUser(linux)).resolves.toBe('unknown')
    expect(linux.lookUp).not.toHaveBeenCalled()
  })

  it('answers unknown when the lookup itself throws', async () => {
    const broken = dependencies([])
    broken.lookUp.mockRejectedValueOnce(new Error('spawn failed'))
    await expect(lookUpOwnUser(broken)).resolves.toBe('unknown')
  })

  it('retries a failed Host lookup once after a pause', async () => {
    const recovered = dependencies(['failed', 'ok'])
    await expect(lookUpHostUser(recovered)).resolves.toBe('ok')
    expect(recovered.wait).toHaveBeenCalledWith(HOST_USER_LOOKUP_RETRY_PAUSE_MS)

    const stale = dependencies(['failed', 'failed'])
    await expect(lookUpHostUser(stale)).resolves.toBe('failed')
    expect(stale.lookUp).toHaveBeenCalledTimes(2)
  })

  it('does not retry a working Host lookup', async () => {
    const fine = dependencies(['ok'])
    await expect(lookUpHostUser(fine)).resolves.toBe('ok')
    expect(fine.lookUp).toHaveBeenCalledOnce()
    expect(fine.wait).not.toHaveBeenCalled()
  })
})
