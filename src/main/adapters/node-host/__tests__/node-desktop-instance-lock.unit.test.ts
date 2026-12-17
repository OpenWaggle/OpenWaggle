import { readFile, symlink, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { PlatformServicesLive } from '../../../platform/platform-services'
import * as Effect from 'effect/Effect'
import { describe, expect, it } from 'vitest'
import { withLegacySessionWriterFence } from '../../../session-host/legacy-session-writer-fence'
import { temporaryTestDirectory } from '../../../test-support/temporary-test-directory'
import {
  HOST_WRITER_LOCK_FILE_NAME,
  makeNodeDesktopInstanceLock,
} from '../node-desktop-instance-lock'

const LIVE_PID = 4242
const DEAD_PID = 9999

function lockFor(stateRoot: string, pid = LIVE_PID) {
  return Effect.runPromise(
    makeNodeDesktopInstanceLock({
      stateRoot,
      platform: 'darwin',
      hostname: 'ada-laptop',
      pid,
      isProcessAlive: (candidate) => candidate !== DEAD_PID,
    }).pipe(Effect.provide(PlatformServicesLive)),
  )
}

describe('the legacy writer lock outside Electron (ADR 0090)', () => {
  it('holds a lock file through the cutover and removes it after', async () => {
    const stateRoot = await temporaryTestDirectory('node-instance-lock-')
    const lock = await lockFor(stateRoot)
    const lockFile = path.join(stateRoot, HOST_WRITER_LOCK_FILE_NAME)

    const seen = await withLegacySessionWriterFence(() => readFile(lockFile, 'utf8'), lock)

    expect(seen).toBe(`${String(LIVE_PID)}\n`)
    await expect(readFile(lockFile)).rejects.toThrow(/ENOENT/u)
  })

  it('refuses while a running desktop app holds Chromium singleton lock', async () => {
    const stateRoot = await temporaryTestDirectory('node-instance-lock-')
    await symlink('ada-laptop-1234', path.join(stateRoot, 'SingletonLock'))

    await expect(
      withLegacySessionWriterFence(async () => 'moved', await lockFor(stateRoot)),
    ).rejects.toThrow('Close the running OpenWaggle window')
  })

  it('takes over the singleton and the lock file of processes that are gone', async () => {
    const stateRoot = await temporaryTestDirectory('node-instance-lock-')
    await symlink(`ada-laptop-${String(DEAD_PID)}`, path.join(stateRoot, 'SingletonLock'))
    await writeFile(path.join(stateRoot, HOST_WRITER_LOCK_FILE_NAME), `${String(DEAD_PID)}\n`)

    await expect(
      withLegacySessionWriterFence(async () => 'moved', await lockFor(stateRoot)),
    ).resolves.toBe('moved')
  })

  it('refuses a second Host while the first holds the lock file', async () => {
    const stateRoot = await temporaryTestDirectory('node-instance-lock-')
    const first = await lockFor(stateRoot)
    const second = await lockFor(stateRoot, LIVE_PID + 1)

    await withLegacySessionWriterFence(async () => {
      expect(await second.requestSingleInstanceLock()).toBe(false)
    }, first)
    expect(await second.requestSingleInstanceLock()).toBe(true)
    await second.releaseSingleInstanceLock()
  })
})
