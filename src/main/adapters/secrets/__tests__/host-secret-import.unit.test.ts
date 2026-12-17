import { chmod, mkdir, stat } from 'node:fs/promises'
import path from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { runPlatformEffect } from '../../../platform/platform-services'
import { PROFILE_CREDENTIALS_DIRECTORY_NAME } from '../../../session-host/profile-credential-storage'
import { temporaryTestDirectory } from '../../../test-support/temporary-test-directory'
import { importProfileCredentialFile } from '../host-secret-import'

/** A credential `validateProfileCredential` accepts: 43 base64url characters. */
const CREDENTIAL = 'a'.repeat(43)
const IDENTITY = 'b'.repeat(64)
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
  platform.name = process.platform
})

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
})
