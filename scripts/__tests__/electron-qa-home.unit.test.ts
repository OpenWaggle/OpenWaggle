import path from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { prepareQaHome } from '../electron-qa-home'

const lease = {
  automationIdentity: 'identity',
  directory: '/tmp/lease',
  metadata: {
    version: 1 as const,
    launcherPid: 1,
    port: 9224,
    profilePath: '/tmp/profile',
    artifactsPath: '/tmp/evidence',
    projectPath: '/project',
  },
}

describe('managed Electron QA home', () => {
  it('creates the QA home, and releases the lease when it cannot', async () => {
    const makeDirectory = vi.fn(() => Promise.resolve())
    const release = vi.fn(() => Promise.resolve())
    await prepareQaHome(lease, { makeDirectory, release })
    expect(makeDirectory).toHaveBeenCalledWith(path.join('/tmp/profile', 'qa-home', '.pi', 'agent'))
    expect(release).not.toHaveBeenCalled()

    const failure = new Error('ENOSPC')
    await expect(
      prepareQaHome(lease, { makeDirectory: () => Promise.reject(failure), release }),
    ).rejects.toBe(failure)
    expect(release).toHaveBeenCalledWith(lease)
  })

  // Electron exits on Windows when the QA home has the AppData\Local of the compile cache and no
  // AppData\Roaming.
  it.each([
    ['win32', true],
    ['darwin', false],
    ['linux', false],
  ] satisfies [NodeJS.Platform, boolean][])(
    'on %s, creates AppData\\Roaming in the QA home: %s',
    async (platform, created) => {
      const makeDirectory = vi.fn((_directory: string) => Promise.resolve())
      const release = vi.fn(() => Promise.resolve())
      await prepareQaHome(lease, { makeDirectory, release }, platform)
      const roaming = path.join('/tmp/profile', 'qa-home', 'AppData', 'Roaming')
      expect(makeDirectory.mock.calls.flat().includes(roaming)).toBe(created)
    },
  )

  it('releases the lease when AppData\\Roaming cannot be created', async () => {
    const failure = new Error('ENOSPC')
    const makeDirectory = vi
      .fn((_directory: string) => Promise.resolve())
      .mockResolvedValueOnce(undefined)
      .mockRejectedValueOnce(failure)
    const release = vi.fn(() => Promise.resolve())
    await expect(prepareQaHome(lease, { makeDirectory, release }, 'win32')).rejects.toBe(failure)
    expect(release).toHaveBeenCalledWith(lease)
  })
})
