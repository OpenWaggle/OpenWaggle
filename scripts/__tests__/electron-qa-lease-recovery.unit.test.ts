import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  QaSlotBusyError,
  qaSharedTemporaryDirectory,
  recoverStaleQaLease,
  releaseQaLease,
} from '../electron-qa-lease'

const QA_CDP_PORT = 9224

describe('an Electron QA lease its launcher no longer holds', () => {
  it('removes an abandoned lease whose PID is alive, and never one another launcher took', async () => {
    // This test's own PID stands for a launcher PID that is another process by now.
    const makeLease = async () => {
      const profilePath = await fs.mkdtemp(
        path.join(qaSharedTemporaryDirectory(), 'openwaggle-qa-profile-'),
      )
      const leasePath = await fs.mkdtemp(path.join(os.tmpdir(), 'openwaggle-qa-test-lease-'))
      await fs.writeFile(
        path.join(leasePath, 'metadata.json'),
        JSON.stringify({
          version: 1,
          launcherPid: process.pid,
          port: QA_CDP_PORT,
          profilePath,
          artifactsPath: '/tmp/evidence',
          projectPath: '/project',
        }),
      )
      return { leasePath, profilePath }
    }
    const abandoned = await makeLease()
    const successor = await makeLease()

    try {
      await expect(recoverStaleQaLease(abandoned.leasePath)).rejects.toBeInstanceOf(QaSlotBusyError)
      await recoverStaleQaLease(abandoned.leasePath, abandoned.profilePath)
      await expect(fs.stat(abandoned.leasePath)).rejects.toThrow()
      await expect(fs.stat(abandoned.profilePath)).rejects.toThrow()

      await expect(
        recoverStaleQaLease(successor.leasePath, abandoned.profilePath),
      ).rejects.toBeInstanceOf(QaSlotBusyError)
      await expect(fs.stat(successor.profilePath)).resolves.toBeDefined()
    } finally {
      for (const created of [abandoned, successor]) {
        await fs.rm(created.leasePath, { force: true, recursive: true })
        await fs.rm(created.profilePath, { force: true, recursive: true })
      }
    }
  })

  it('releases its profile and leaves a lease another launcher holds by then', async () => {
    const makeProfile = () =>
      fs.mkdtemp(path.join(qaSharedTemporaryDirectory(), 'openwaggle-qa-profile-'))
    const [ownProfile, nextProfile] = await Promise.all([makeProfile(), makeProfile()])
    const leasePath = await fs.mkdtemp(path.join(os.tmpdir(), 'openwaggle-qa-test-lease-'))
    const metadata = (profilePath: string) => ({
      version: 1 as const,
      launcherPid: process.pid,
      port: QA_CDP_PORT,
      profilePath,
      artifactsPath: '/tmp/evidence',
      projectPath: '/project',
    })
    // This launcher was taken for dead: its lease was removed and the next launcher has the port.
    await fs.writeFile(path.join(leasePath, 'metadata.json'), JSON.stringify(metadata(nextProfile)))

    try {
      await releaseQaLease({
        automationIdentity: 'identity',
        directory: leasePath,
        metadata: metadata(ownProfile),
      })

      await expect(fs.stat(ownProfile)).rejects.toThrow()
      await expect(fs.stat(path.join(leasePath, 'metadata.json'))).resolves.toBeDefined()
      await expect(fs.stat(nextProfile)).resolves.toBeDefined()
    } finally {
      await fs.rm(leasePath, { force: true, recursive: true })
      await fs.rm(ownProfile, { force: true, recursive: true })
      await fs.rm(nextProfile, { force: true, recursive: true })
    }
  })
})
