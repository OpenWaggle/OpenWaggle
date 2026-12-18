/**
 * The Host's secret files are written durably (ADR 0089): each temporary file is synced to disk
 * before it is renamed or linked into place, so a crash leaves the old file or the new one, never
 * an empty secret, credential or move record under its name.
 */
import path from 'node:path'
import * as Effect from 'effect/Effect'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { runPlatformEffect } from '../../../platform/platform-services'
import { PROFILE_CREDENTIALS_DIRECTORY_NAME } from '../../../session-host/profile-credential-storage'
import { restoreNodePlatformServices } from '../../../test-support/platform-file-system'
import { temporaryTestDirectory } from '../../../test-support/temporary-test-directory'
import { importProfileCredentialFile } from '../host-secret-import'
import { recordKeychainSecretMoved } from '../keychain-secret-sources'
import { makeOwnerFileSecretStore } from '../owner-file-secret-store'
import { logFileOperations, placedOnlyAfterSync } from './file-operation-log'

const platform = vi.hoisted(() => {
  const state: { name: NodeJS.Platform } = { name: process.platform }
  return state
})

vi.mock(import('../../platform/platform-info'), async (importOriginal) => ({
  ...(await importOriginal()),
  osPlatform: () => platform.name,
}))

/** A credential `validateProfileCredential` accepts: 43 base64url characters. */
const CREDENTIAL = 'a'.repeat(43)
const IDENTITY = 'b'.repeat(64)

afterEach(() => {
  restoreNodePlatformServices()
  platform.name = process.platform
})

/** Writes one secret over another and creates one, logging the file operations. */
async function writeSecrets(stateRoot: string) {
  const { operations } = logFileOperations()
  const directory = await runPlatformEffect(
    Effect.gen(function* () {
      const store = yield* makeOwnerFileSecretStore(stateRoot)
      yield* store.set('web-search-key.brave', new TextEncoder().encode('first'))
      yield* store.create('host-secret-key', new TextEncoder().encode('key'))
      return store.directory
    }),
  )
  return { operations, directory }
}

describe("the Host's secret files survive a crash (ADR 0089)", () => {
  it('syncs a secret before it replaces or creates one', async () => {
    const { operations } = await writeSecrets(await temporaryTestDirectory('secret-durability-'))

    expect(operations.filter((operation) => !operation.startsWith('sync '))).toHaveLength(2)
    expect(placedOnlyAfterSync(operations)).toBe(true)
  })

  it('syncs the secrets folder after each secret is renamed or linked into it', async () => {
    platform.name = 'linux'
    const { operations, directory } = await writeSecrets(
      await temporaryTestDirectory('secret-durability-'),
    )

    const placed = operations.flatMap((operation, index) =>
      operation.startsWith('rename ') || operation.startsWith('link ') ? [index] : [],
    )
    expect(placed).toHaveLength(2)
    for (const index of placed) expect(operations[index + 1]).toBe(`sync ${directory}`)
  })

  it('does not open the secrets folder to sync it on Windows', async () => {
    platform.name = 'win32'
    const { operations, directory } = await writeSecrets(
      await temporaryTestDirectory('secret-durability-'),
    )

    expect(operations).not.toContain(`sync ${directory}`)
    expect(placedOnlyAfterSync(operations)).toBe(true)
  })

  it.each([
    ['links a new one into place', false],
    ['renames one over the one there', true],
  ])(
    'syncs a moved profile credential before it %s, and its folder after',
    async (_placing, replacing) => {
      platform.name = 'linux'
      const stateRoot = await temporaryTestDirectory('secret-durability-')
      const folder = path.join(stateRoot, PROFILE_CREDENTIALS_DIRECTORY_NAME)
      if (replacing) {
        await runPlatformEffect(importProfileCredentialFile(stateRoot, IDENTITY, 'd'.repeat(43)))
      }
      const { operations } = logFileOperations()

      // A move time after the stored credential was written, so it is replaced.
      const since = replacing ? Date.now() + 60_000 : undefined
      await expect(
        runPlatformEffect(importProfileCredentialFile(stateRoot, IDENTITY, CREDENTIAL, since)),
      ).resolves.toBe(true)

      const placing = replacing ? 'rename ' : 'link '
      const placed = operations.findIndex(
        (operation) => operation.startsWith(placing) && operation.includes(IDENTITY),
      )
      expect(placed).not.toBe(-1)
      expect(operations[placed + 1]).toBe(`sync ${folder}`)
      expect(placedOnlyAfterSync(operations)).toBe(true)
    },
  )

  it('does not open the profile credentials folder to sync it on Windows', async () => {
    platform.name = 'win32'
    const stateRoot = await temporaryTestDirectory('secret-durability-')
    const { operations } = logFileOperations()

    await runPlatformEffect(importProfileCredentialFile(stateRoot, IDENTITY, CREDENTIAL))

    expect(operations).not.toContain(
      `sync ${path.join(stateRoot, PROFILE_CREDENTIALS_DIRECTORY_NAME)}`,
    )
  })

  it('syncs the keychain move record before it renames it over the old one', async () => {
    const userData = await temporaryTestDirectory('secret-durability-')
    const { operations } = logFileOperations()

    await runPlatformEffect(
      recordKeychainSecretMoved(
        { userData, sharedMcpDirectory: path.join(userData, 'shared-mcp') },
        {
          kind: 'web-search-keys',
          path: path.join(userData, 'web-search-keys.json'),
          shared: false,
        },
        { fileVersion: '1:2:3', unopened: [] },
      ),
    )

    expect(operations.some((operation) => operation.startsWith('rename '))).toBe(true)
    expect(placedOnlyAfterSync(operations)).toBe(true)
  })
})
