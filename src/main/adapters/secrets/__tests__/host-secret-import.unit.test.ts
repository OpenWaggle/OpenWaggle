import { createHash } from 'node:crypto'
import { chmod, mkdir, readdir, stat } from 'node:fs/promises'
import path from 'node:path'
import * as Effect from 'effect/Effect'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { runPlatformEffect } from '../../../platform/platform-services'
import {
  PROFILE_CREDENTIALS_DIRECTORY_NAME,
  readStoredProfileCredential,
} from '../../../session-host/profile-credential-storage'
import {
  installFileSystemOverrides,
  restoreNodePlatformServices,
} from '../../../test-support/platform-file-system'
import { temporaryTestDirectory } from '../../../test-support/temporary-test-directory'
import { importProfileCredentialFile } from '../host-secret-import'
import { readTargetHalfWayThroughWrites, refuseLinks } from './no-hard-links'

/** A credential `validateProfileCredential` accepts: 43 base64url characters. */
const CREDENTIAL = 'a'.repeat(43)
const IDENTITY = 'b'.repeat(64)
const PROFILE = 'phone'
const PROFILE_IDENTITY = createHash('sha256').update(PROFILE).digest('hex')
const PERMISSION_BITS = 0o777
const OWNER_ONLY_FOLDER = 0o700

const platform = vi.hoisted(() => {
  const state: { name: NodeJS.Platform } = { name: process.platform }
  return state
})

vi.mock(import('../../platform/platform-info'), async (importOriginal) => ({
  ...(await importOriginal()),
  osPlatform: () => platform.name,
}))

afterEach(() => {
  restoreNodePlatformServices()
  platform.name = process.platform
})

const importCredential = (stateRoot: string, value: string) =>
  runPlatformEffect(importProfileCredentialFile(stateRoot, PROFILE_IDENTITY, value))

describe('the move of a profile credential into the Host (ADR 0090)', () => {
  it('makes a profile credentials folder left open to others owner-only', async () => {
    platform.name = 'linux'
    const stateRoot = await temporaryTestDirectory('host-secret-import-')
    const folder = path.join(stateRoot, PROFILE_CREDENTIALS_DIRECTORY_NAME)
    await mkdir(folder, { mode: 0o755 })
    await chmod(folder, 0o755)

    await expect(
      runPlatformEffect(importProfileCredentialFile(stateRoot, IDENTITY, CREDENTIAL)),
    ).resolves.toBe(true)

    expect((await stat(folder)).mode & PERMISSION_BITS).toBe(OWNER_ONLY_FOLDER)
  })

  // Without hard links the import failed (#640 review); it now places the file the way the Host
  // secret store creates one.
  it('moves a credential where the file system has no hard links, and keeps the one there', async () => {
    const stateRoot = await temporaryTestDirectory('host-secret-import-')
    const target = path.join(
      stateRoot,
      PROFILE_CREDENTIALS_DIRECTORY_NAME,
      `${PROFILE_IDENTITY}.host-credential`,
    )
    const { seen } = readTargetHalfWayThroughWrites(target)

    await expect(importCredential(stateRoot, 'c'.repeat(43))).resolves.toBe(true)
    await expect(importCredential(stateRoot, 'd'.repeat(43))).resolves.toBe(false)

    // Read half way through each write, the name held nothing: the credential is renamed in whole.
    expect(seen.length).toBeGreaterThan(0)
    expect(seen.filter((text) => text !== undefined)).toEqual([])
    await expect(readStoredProfileCredential({ stateRoot, profileName: PROFILE })).resolves.toBe(
      'c'.repeat(43),
    )
    expect(await readdir(path.dirname(target))).toEqual([path.basename(target)])
  })

  it('gives one of two moves at once the name where links fail', async () => {
    installFileSystemOverrides((node) => ({
      ...refuseLinks,
      rename: (from, to) => Effect.sleep(30).pipe(Effect.andThen(node.rename(from, to))),
    }))
    const stateRoot = await temporaryTestDirectory('host-secret-import-')

    const outcomes = await Promise.all([
      importCredential(stateRoot, 'c'.repeat(43)),
      importCredential(stateRoot, 'd'.repeat(43)),
    ])

    expect(outcomes.toSorted()).toEqual([false, true])
    await expect(readStoredProfileCredential({ stateRoot, profileName: PROFILE })).resolves.toBe(
      (outcomes[0] ? 'c' : 'd').repeat(43),
    )
  })
})
