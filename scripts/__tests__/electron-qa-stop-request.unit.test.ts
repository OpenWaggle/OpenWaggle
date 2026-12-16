import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  isQaStopRequestPending,
  requestQaStop,
  takeQaStopRequest,
  watchQaStopRequests,
} from '../electron-qa-stop-request'

const PORT = 9224
const INTERVAL_MS = 5
const PROFILE = '/tmp/profile'

describe('asking a hidden QA launcher to stop', () => {
  let directory = ''
  const metadata = (profilePath = PROFILE) => ({
    version: 1 as const,
    launcherPid: 500,
    port: PORT,
    profilePath,
    artifactsPath: '/tmp/evidence',
    projectPath: '/project',
  })
  const lease = () => ({ directory, metadata: metadata() })
  /** The port's lease as the launcher reads it: its own unless a case says otherwise. */
  const held = () => Promise.resolve(lease())

  beforeEach(async () => {
    directory = await fs.mkdtemp(path.join(os.tmpdir(), 'openwaggle-qa-stop-request-'))
  })
  afterEach(async () => {
    await fs.rm(directory, { force: true, recursive: true })
  })

  it('leaves a request that waits until a launcher takes it', async () => {
    await expect(takeQaStopRequest(lease(), held)).resolves.toBeNull()

    await expect(requestQaStop(directory, PROFILE)).resolves.toBe(true)
    await expect(isQaStopRequestPending(directory)).resolves.toBe(true)
    // One finished file: a launcher never reads a request that is still being written.
    await expect(fs.readdir(directory)).resolves.toEqual(['stop-requested'])
    await expect(fs.readFile(path.join(directory, 'stop-requested'), 'utf8')).resolves.toBe(PROFILE)

    await expect(takeQaStopRequest(lease(), held)).resolves.toBe('requested')
    await expect(isQaStopRequestPending(directory)).resolves.toBe(false)
    await expect(takeQaStopRequest(lease(), held)).resolves.toBeNull()
  })

  it('removes a request meant for the launcher that held the port before, and runs on', async () => {
    // The requester read the old lease, and this launcher took the port before the file landed.
    await requestQaStop(directory, '/tmp/previous-profile')

    await expect(takeQaStopRequest(lease(), held)).resolves.toBeNull()
    await expect(isQaStopRequestPending(directory)).resolves.toBe(false)
  })

  it('has nothing to ask once the lease is gone', async () => {
    await fs.rm(directory, { recursive: true })

    await expect(requestQaStop(directory, PROFILE)).resolves.toBe(false)
    await expect(isQaStopRequestPending(directory)).resolves.toBe(false)
  })

  it.each([
    { name: 'removed', current: null },
    { name: "another launcher's", current: { directory: '', metadata: metadata('/tmp/next') } },
  ])('tells the launcher its lease was $name', async ({ current }) => {
    await requestQaStop(directory, PROFILE)

    await expect(takeQaStopRequest(lease(), () => Promise.resolve(current))).resolves.toBe(
      'lease-lost',
    )
  })

  it('stops the launcher once, and still takes a request made during its shutdown', async () => {
    const onStop = vi.fn()
    const stopWatching = watchQaStopRequests(lease(), held, onStop, INTERVAL_MS)
    try {
      await requestQaStop(directory, PROFILE)
      await vi.waitFor(() => expect(onStop).toHaveBeenCalledExactlyOnceWith('requested'))

      await requestQaStop(directory, PROFILE)
      await vi.waitFor(async () => expect(await isQaStopRequestPending(directory)).toBe(false))
      expect(onStop).toHaveBeenCalledOnce()
    } finally {
      stopWatching()
    }
  })

  it('takes no request after the watch ends', async () => {
    const onStop = vi.fn()
    watchQaStopRequests(lease(), held, onStop, INTERVAL_MS)()

    await requestQaStop(directory, PROFILE)
    await new Promise((resolve) => setTimeout(resolve, INTERVAL_MS * 4))

    expect(onStop).not.toHaveBeenCalled()
    await expect(isQaStopRequestPending(directory)).resolves.toBe(true)
  })
})
