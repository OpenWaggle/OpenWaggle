import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import * as Context from 'effect/Context'
import * as Effect from 'effect/Effect'
import * as FileSystem from 'effect/FileSystem'
import * as PlatformError from 'effect/PlatformError'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { installPlatformServices } from '../../platform/platform-services'
import { nodePlatformServices } from '../../test-support/platform-file-system'

const mocks: { chmodFailurePath: string | null; failLink: boolean; missingReads: number } = {
  chmodFailurePath: null,
  failLink: false,
  missingReads: 0,
}

function failure(tag: 'NotFound' | 'PermissionDenied', method: string, path: string) {
  return PlatformError.systemError({
    _tag: tag,
    module: 'FileSystem',
    method,
    pathOrDescriptor: path,
  })
}

/** Node's file system with the failures each test asks for. */
function failingServices() {
  const services = nodePlatformServices()
  const real = Context.get(services, FileSystem.FileSystem)
  const fileSystem = FileSystem.makeNoop({
    ...real,
    chmod: (targetPath, mode) =>
      targetPath === mocks.chmodFailurePath
        ? Effect.fail(failure('PermissionDenied', 'chmod', targetPath))
        : real.chmod(targetPath, mode),
    link: (existingPath, newPath) =>
      mocks.failLink
        ? Effect.fail(failure('PermissionDenied', 'link', newPath))
        : real.link(existingPath, newPath),
    readFileString: (targetPath, encoding) => {
      if (mocks.missingReads > 0) {
        mocks.missingReads -= 1
        return Effect.fail(failure('NotFound', 'readFileString', targetPath))
      }
      return real.readFileString(targetPath, encoding)
    },
  })
  return Context.add(services, FileSystem.FileSystem, fileSystem)
}

import { ensureLocalUserCredential } from '../local-user-credential'

describe('Local Session credential temporary-link cleanup', () => {
  let temporaryRoot = ''

  beforeEach(async () => {
    temporaryRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'openwaggle-credential-cleanup-'))
    mocks.chmodFailurePath = null
    mocks.failLink = false
    mocks.missingReads = 0
    installPlatformServices(failingServices())
  })

  afterEach(async () => {
    installPlatformServices(nodePlatformServices())
    await fs.rm(temporaryRoot, { recursive: true, force: true })
  })

  it('removes the winner temporary link when installed-credential chmod fails', async () => {
    const credentialPath = path.join(temporaryRoot, 'winner.credential')
    mocks.chmodFailurePath = credentialPath

    await expect(ensureLocalUserCredential(credentialPath)).rejects.toThrow(
      'PermissionDenied: FileSystem.chmod',
    )

    const entries = await fs.readdir(temporaryRoot)
    const installed = (await fs.readFile(credentialPath, 'utf8')).trim()
    const stats = await fs.stat(credentialPath)
    expect(entries).toEqual(['winner.credential'])
    expect(Buffer.from(installed, 'base64url')).toHaveLength(32)
    expect(stats.nlink).toBe(1)
  })

  it('removes an EEXIST loser temporary link when installed-credential chmod fails', async () => {
    const credentialPath = path.join(temporaryRoot, 'loser.credential')
    const installed = Buffer.alloc(32, 7).toString('base64url')
    await fs.writeFile(credentialPath, `${installed}\n`, { mode: 0o600 })
    mocks.missingReads = 1
    mocks.chmodFailurePath = credentialPath

    await expect(ensureLocalUserCredential(credentialPath)).rejects.toThrow(
      'PermissionDenied: FileSystem.chmod',
    )

    const entries = await fs.readdir(temporaryRoot)
    const persisted = (await fs.readFile(credentialPath, 'utf8')).trim()
    const stats = await fs.stat(credentialPath)
    expect(entries).toEqual(['loser.credential'])
    expect(persisted).toBe(installed)
    expect(stats.nlink).toBe(1)
  })

  it('removes the temporary credential when hard-link installation fails', async () => {
    const credentialPath = path.join(temporaryRoot, 'failed-link.credential')
    mocks.failLink = true

    await expect(ensureLocalUserCredential(credentialPath)).rejects.toThrow(
      'PermissionDenied: FileSystem.link',
    )

    await expect(fs.readdir(temporaryRoot)).resolves.toEqual([])
    await expect(fs.stat(credentialPath)).rejects.toThrow()
  })
})
