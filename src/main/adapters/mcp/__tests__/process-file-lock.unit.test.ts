import { tmpdir } from 'node:os'
import path from 'node:path'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { withProcessFileLock } from '../process-file-lock'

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

describe('withProcessFileLock when its lock is compromised', () => {
  it('logs it and lets the operation end without releasing a lock it lost', async () => {
    // As proper-lockfile does: its update timer finds the lock folder gone and calls
    // onCompromised, whose default throws; a release after that rejects with ERELEASED.
    let compromise = () => {}
    lockMock.mockImplementation(
      async (_target: string, options: { onCompromised?: (error: Error) => void }) => {
        let lost = false
        compromise = () => {
          lost = true
          const error = Object.assign(new Error('lock folder is gone'), { code: 'ECOMPROMISED' })
          const onCompromised =
            options.onCompromised ??
            ((thrown: Error) => {
              throw thrown
            })
          onCompromised(error)
        }
        return async () => {
          if (lost) {
            throw Object.assign(new Error('Lock is already released'), { code: 'ERELEASED' })
          }
          await releaseMock()
        }
      },
    )

    await expect(
      withProcessFileLock(path.join(tmpdir(), 'openwaggle-lock-compromised'), async () => {
        compromise()
        return 'completed'
      }),
    ).resolves.toBe('completed')

    expect(releaseMock).not.toHaveBeenCalled()
    expect(logger.warn).toHaveBeenCalledWith(
      expect.stringContaining('lost'),
      expect.objectContaining({ error: 'lock folder is gone' }),
    )
  })
  /*
   * Its integration test failed under load: the refresh that found the lock lost landed after the
   * operation returned, while the holder record was being removed, and the release then rejected.
   */
  it('ends normally when the lock is found lost only after the operation returned', async () => {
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
    ).resolves.toBe('completed')

    expect(logger.warn).toHaveBeenCalledOnce()
  })
})
