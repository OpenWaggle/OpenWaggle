import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  installCredentialInBoundDirectory,
  ProfileCredentialInstallerRecoveryError,
  profileCredentialInstallerFailure,
} from '../profile-credential-bound-installer'
import {
  type CredentialInstallerFiles,
  installCredential,
} from '../../adapters/process-entries/profile-credential-installer'

function runFailedInstaller(
  mode: 'create' | 'replace',
  cleanupCode = 'EACCES',
  rollbackFailure: 'none' | 'link' | 'unlink' = 'none',
) {
  const locked = Object.assign(new Error('pending cleanup failed'), { code: cleanupCode })
  const occupied = Object.assign(new Error('target exists'), { code: 'EEXIST' })
  const missing = Object.assign(new Error('displaced does not exist'), { code: 'ENOENT' })
  let displacedLookupCount = 0
  const filesystem = {
    readFileSync: vi.fn(() => Buffer.from('secret')),
    writeFileSync: vi.fn(),
    linkSync: vi.fn(() => {
      if (mode === 'create') throw occupied
      if (rollbackFailure === 'link') throw locked
    }),
    unlinkSync: vi.fn((name: string) => {
      if (name === 'pending') throw locked
      if (name === 'displaced' && rollbackFailure === 'unlink') throw locked
    }),
    existsSync: vi.fn((name: string) => {
      if (rollbackFailure !== 'none') return name === 'displaced'
      return mode === 'replace' && name === 'target'
    }),
    renameSync: vi.fn(),
    lstatSync: vi.fn(() => {
      if (mode === 'create') throw missing
      if (rollbackFailure !== 'none' && displacedLookupCount++ === 0) throw occupied
      return { dev: 3, ino: 4, isFile: () => false }
    }),
  } satisfies CredentialInstallerFiles
  const stderr = { write: vi.fn() }
  const exitCode = installCredential(
    {
      mode,
      target: 'target',
      pending: 'pending',
      displaced: 'displaced',
      expectedDirectory: '1:2',
      expectedIdentity: 'wrong',
      expectedDigest: 'wrong',
    },
    filesystem,
    stderr.write,
  )
  return { process: { exitCode, stderr }, filesystem }
}

describe('profile credential bound installer', () => {
  let root = ''

  beforeEach(async () => {
    root = await fs.mkdtemp(path.join(os.tmpdir(), 'openwaggle-credential-install-'))
  })

  afterEach(async () => {
    await fs.rm(root, { recursive: true, force: true })
  })

  it('rejects a destination directory replaced before the helper pins it', async () => {
    const directory = path.join(root, 'credentials')
    const moved = path.join(root, 'credentials-authorized')
    const sourcePath = path.join(root, 'credential.source')
    await Promise.all([fs.mkdir(directory), fs.writeFile(sourcePath, 'secret')])
    const stats = await fs.stat(directory)
    const sourceHandle = await fs.open(sourcePath, 'r')
    try {
      await expect(
        installCredentialInBoundDirectory({
          directory,
          directoryIdentity: `${stats.dev}:${stats.ino}`,
          targetName: 'profile.credential',
          mode: 'create',
          sourceHandle: { descriptor: sourceHandle.fd },
          beforeSpawn: async () => {
            await fs.rename(directory, moved)
            await fs.symlink(moved, directory)
          },
        }),
      ).rejects.toThrow()
    } finally {
      await sourceHandle.close()
    }
    await expect(fs.readdir(moved)).resolves.toEqual([])
  })

  it('reports a protected pending file when cleanup fails after installation fails', () => {
    const { process, filesystem } = runFailedInstaller('create')
    expect(process.exitCode).toBe(78)
    expect(filesystem.unlinkSync).toHaveBeenCalledWith('pending')
    expect(process.stderr.write).toHaveBeenCalledWith(
      expect.stringContaining('Pending credential cleanup failed'),
    )
    expect(
      profileCredentialInstallerFailure({
        exitCode: process.exitCode ?? null,
        directory: '/protected',
        pendingName: 'pending',
        displacedName: 'displaced',
      }),
    ).toMatchObject({
      recoveryLocations: ['/protected/pending'],
    })
  })

  it('reports both protected artifacts when rollback is occupied and pending cleanup fails', () => {
    const { process, filesystem } = runFailedInstaller('replace')
    expect(process.exitCode).toBe(79)
    expect(filesystem.unlinkSync).toHaveBeenCalledWith('pending')
    const failure = profileCredentialInstallerFailure({
      exitCode: process.exitCode ?? null,
      directory: '/protected',
      pendingName: 'pending',
      displacedName: 'displaced',
    })
    expect(failure).toBeInstanceOf(ProfileCredentialInstallerRecoveryError)
    expect(failure).toMatchObject({
      recoveryLocations: ['/protected/pending', '/protected/displaced'],
    })
  })

  it('ignores only a pending file that has already been removed', () => {
    const { process } = runFailedInstaller('create', 'ENOENT')
    expect(process.exitCode).toBe(75)
    expect(process.stderr.write).not.toHaveBeenCalledWith(
      expect.stringContaining('Pending credential cleanup failed'),
    )
  })

  it('reports the displaced original when rollback linking fails but pending cleanup succeeds', () => {
    const { process } = runFailedInstaller('replace', 'ENOENT', 'link')
    expect(process.exitCode).toBe(77)
    expect(
      profileCredentialInstallerFailure({
        exitCode: process.exitCode ?? null,
        directory: '/protected',
        pendingName: 'pending',
        displacedName: 'displaced',
      }),
    ).toMatchObject({ recoveryLocations: ['/protected/displaced'] })
  })

  it('reports both artifacts when rollback unlink and pending cleanup both fail', () => {
    const { process } = runFailedInstaller('replace', 'EACCES', 'unlink')
    expect(process.exitCode).toBe(79)
    expect(
      profileCredentialInstallerFailure({
        exitCode: process.exitCode ?? null,
        directory: '/protected',
        pendingName: 'pending',
        displacedName: 'displaced',
      }),
    ).toMatchObject({
      recoveryLocations: ['/protected/pending', '/protected/displaced'],
    })
  })

  it('reports both possible artifacts after an indeterminate child exit', () => {
    expect(
      profileCredentialInstallerFailure({
        exitCode: null,
        directory: '/protected',
        pendingName: 'pending',
        displacedName: 'displaced',
      }),
    ).toMatchObject({
      recoveryLocations: ['/protected/pending', '/protected/displaced'],
    })
  })
})
