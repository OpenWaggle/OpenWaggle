/**
 * The Host's secret files are written durably (ADR 0089): each temporary file is synced to disk
 * before it is renamed or linked into place, so a crash leaves the old file or the new one, never
 * an empty secret, credential or move record under its name.
 */
import path from 'node:path'
import * as Effect from 'effect/Effect'
import { afterEach, describe, expect, it } from 'vitest'
import { runPlatformEffect } from '../../../platform/platform-services'
import { restoreNodePlatformServices } from '../../../test-support/platform-file-system'
import { temporaryTestDirectory } from '../../../test-support/temporary-test-directory'
import { importProfileCredentialFile } from '../host-secret-import'
import { recordKeychainSecretMoved } from '../keychain-secret-sources'
import { makeOwnerFileSecretStore } from '../owner-file-secret-store'
import { logFileOperations, placedOnlyAfterSync } from './file-operation-log'

/** A credential `validateProfileCredential` accepts: 43 base64url characters. */
const CREDENTIAL = 'a'.repeat(43)
const IDENTITY = 'b'.repeat(64)

afterEach(restoreNodePlatformServices)

describe("the Host's secret files survive a crash (ADR 0089)", () => {
  it('syncs a secret before it replaces or creates one', async () => {
    const stateRoot = await temporaryTestDirectory('secret-durability-')
    const { operations } = logFileOperations()

    await runPlatformEffect(
      Effect.gen(function* () {
        const store = yield* makeOwnerFileSecretStore(stateRoot)
        yield* store.set('web-search-key.brave', new TextEncoder().encode('first'))
        yield* store.create('host-secret-key', new TextEncoder().encode('key'))
      }),
    )

    expect(operations.filter((operation) => !operation.startsWith('sync '))).toHaveLength(2)
    expect(placedOnlyAfterSync(operations)).toBe(true)
  })

  it('syncs a moved profile credential before it links it into place', async () => {
    const stateRoot = await temporaryTestDirectory('secret-durability-')
    const { operations } = logFileOperations()

    await expect(
      runPlatformEffect(importProfileCredentialFile(stateRoot, IDENTITY, CREDENTIAL)),
    ).resolves.toBe(true)

    expect(operations.some((operation) => operation.startsWith('link '))).toBe(true)
    expect(placedOnlyAfterSync(operations)).toBe(true)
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
