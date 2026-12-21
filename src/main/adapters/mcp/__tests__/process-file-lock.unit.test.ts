import { tmpdir } from 'node:os'
import path from 'node:path'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  ProcessFileLockLostError,
  retryOnceWhenProcessFileLockLost,
  withProcessFileLock,
} from '../process-file-lock'

const { lockMock, releaseMock } = vi.hoisted(() => ({
  lockMock: vi.fn(),
  releaseMock: vi.fn(async () => undefined),
}))

vi.mock('proper-lockfile', () => ({
  default: { lock: lockMock },
}))

const logger = vi.hoisted(() => ({ warn: vi.fn() }))
vi.mock('../../../logger', () => ({
  createLogger: () => ({ error: vi.fn(), warn: logger.warn, info: vi.fn(), debug: vi.fn() }),
}))

beforeEach(() => {
  lockMock.mockReset()
  releaseMock.mockClear()
  logger.warn.mockClear()
})

describe('withProcessFileLock wait policy', () => {
  it('waits through contention and runs after the lock becomes available', async () => {
    lockMock
      .mockRejectedValueOnce(Object.assign(new Error('busy'), { code: 'ELOCKED' }))
      .mockResolvedValueOnce(releaseMock)
    const operation = vi.fn(async () => 'completed')

    await expect(
      withProcessFileLock(path.join(tmpdir(), 'openwaggle-lock-contention'), operation, {
        waitUntilAvailable: true,
      }),
    ).resolves.toBe('completed')

    expect(lockMock).toHaveBeenCalledTimes(2)
    expect(operation).toHaveBeenCalledOnce()
    expect(releaseMock).toHaveBeenCalledOnce()
  })

  it('propagates permanent lock acquisition errors without retrying', async () => {
    const permanent = Object.assign(new Error('read-only filesystem'), { code: 'EROFS' })
    lockMock.mockRejectedValue(permanent)

    await expect(
      withProcessFileLock(
        path.join(tmpdir(), 'openwaggle-lock-permanent-error'),
        async () => undefined,
        { waitUntilAvailable: true },
      ),
    ).rejects.toBe(permanent)

    expect(lockMock).toHaveBeenCalledOnce()
  })

  it('gives up with an error when a live holder keeps the lock past the wait limit', async () => {
    lockMock.mockRejectedValue(Object.assign(new Error('busy'), { code: 'ELOCKED' }))
    const operation = vi.fn(async () => 'never')

    await expect(
      withProcessFileLock(path.join(tmpdir(), 'openwaggle-lock-held'), operation, {
        waitUntilAvailable: true,
        maxWaitMs: 50,
      }),
    ).rejects.toThrow('still held by another process')

    expect(operation).not.toHaveBeenCalled()
  })
})

/** A lock whose `compromise()` does what proper-lockfile's update timer does on finding it lost. */
function compromisableLock() {
  const lock = { compromise: () => {} }
  lockMock.mockImplementation(
    async (_target: string, options: { onCompromised?: (error: Error) => void }) => {
      let lost = false
      lock.compromise = () => {
        lost = true
        const error = Object.assign(new Error('lock folder is gone'), { code: 'ECOMPROMISED' })
        // proper-lockfile's default throws, from a timer callback: an uncaught crash.
        const onCompromised =
          options.onCompromised ??
          ((thrown: Error) => {
            throw thrown
          })
        onCompromised(error)
      }
      return async () => {
        // A release after that rejects with ERELEASED.
        if (lost) {
          throw Object.assign(new Error('Lock is already released'), { code: 'ERELEASED' })
        }
        await releaseMock()
      }
    },
  )
  return lock
}

describe('withProcessFileLock when its lock is compromised', () => {
  it('logs it, lets the operation end, then rejects with what the operation returned', async () => {
    const lock = compromisableLock()

    const lost = await withProcessFileLock(
      path.join(tmpdir(), 'openwaggle-lock-compromised'),
      async () => {
        lock.compromise()
        return 'completed'
      },
    ).catch((error: unknown) => error)

    expect(lost).toBeInstanceOf(ProcessFileLockLostError)
    expect(lost).toMatchObject({ result: 'completed' })
    expect(releaseMock).not.toHaveBeenCalled()
    expect(logger.warn).toHaveBeenCalledWith(
      expect.stringContaining('lost'),
      expect.objectContaining({ error: 'lock folder is gone' }),
    )
  })

  it("rejects with the operation's own error when the operation failed", async () => {
    const lock = compromisableLock()
    const failure = new Error('disk full')

    await expect(
      withProcessFileLock(path.join(tmpdir(), 'openwaggle-lock-compromised-failed'), async () => {
        lock.compromise()
        throw failure
      }),
    ).rejects.toBe(failure)
  })

  /*
   * Its integration test failed under load: the refresh that found the lock lost landed after the
   * operation returned, while the holder record was being removed, and the release then rejected.
   */
  it('rejects as lost, not as released, when the loss is found after the operation', async () => {
    lockMock.mockImplementation(
      async (_target: string, options: { onCompromised?: (error: Error) => void }) => async () => {
        options.onCompromised?.(
          Object.assign(new Error('lock folder is gone'), { code: 'ECOMPROMISED' }),
        )
        throw Object.assign(new Error('Lock is already released'), { code: 'ERELEASED' })
      },
    )

    await expect(
      withProcessFileLock(
        path.join(tmpdir(), 'openwaggle-lock-compromised-late'),
        async () => 'completed',
      ),
    ).rejects.toBeInstanceOf(ProcessFileLockLostError)

    expect(logger.warn).toHaveBeenCalledOnce()
  })
})

describe('retryOnceWhenProcessFileLockLost', () => {
  it('makes a change whose lock was lost once more, and answers the retry', async () => {
    const lock = compromisableLock()
    const target = path.join(tmpdir(), 'openwaggle-lock-retried')
    let runs = 0
    const run = () =>
      withProcessFileLock(target, async () => {
        runs += 1
        if (runs === 1) lock.compromise()
        return runs
      })

    await expect(retryOnceWhenProcessFileLockLost(run)).resolves.toBe(2)
    expect(releaseMock).toHaveBeenCalledOnce()
  })

  it("merges the lost run's result with the retry's", async () => {
    const lock = compromisableLock()
    let runs = 0
    const run = () =>
      withProcessFileLock(path.join(tmpdir(), 'openwaggle-lock-merged'), async () => {
        runs += 1
        if (runs === 1) lock.compromise()
        return runs === 1
      })

    await expect(
      retryOnceWhenProcessFileLockLost(run, (lost, retried) => retried || lost === true),
    ).resolves.toBe(true)
  })

  it('rejects when the lock is lost again', async () => {
    const lock = compromisableLock()
    const run = () =>
      withProcessFileLock(path.join(tmpdir(), 'openwaggle-lock-lost-twice'), async () => {
        lock.compromise()
        return 'changed'
      })

    await expect(retryOnceWhenProcessFileLockLost(run)).rejects.toBeInstanceOf(
      ProcessFileLockLostError,
    )
  })

  it('leaves any other failure alone', async () => {
    lockMock.mockResolvedValue(releaseMock)
    const operation = vi.fn(async () => {
      throw new Error('disk full')
    })

    await expect(
      retryOnceWhenProcessFileLockLost(() =>
        withProcessFileLock(path.join(tmpdir(), 'openwaggle-lock-other-failure'), operation),
      ),
    ).rejects.toThrow('disk full')
    expect(operation).toHaveBeenCalledOnce()
  })
})
