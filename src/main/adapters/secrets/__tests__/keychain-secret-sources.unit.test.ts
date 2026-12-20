import { writeFile } from 'node:fs/promises'
import path from 'node:path'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { runPlatformEffect } from '../../../platform/platform-services'
import { temporaryTestDirectory } from '../../../test-support/temporary-test-directory'
import {
  KEYCHAIN_SECRET_MOVE_RECORD_NAME,
  readKeychainSecretMoveRecord,
} from '../keychain-secret-sources'

const logger = vi.hoisted(() => ({ warn: vi.fn() }))
vi.mock('../../../logger', () => ({
  createLogger: () => ({ error: vi.fn(), warn: logger.warn, info: vi.fn(), debug: vi.fn() }),
}))

const EMPTY_RECORD = { version: 1, moved: {} }

async function locationsWithRecord(record?: string) {
  const userData = await temporaryTestDirectory('keychain-move-record-')
  if (record !== undefined) {
    await writeFile(path.join(userData, KEYCHAIN_SECRET_MOVE_RECORD_NAME), record)
  }
  return { userData, sharedMcpDirectory: path.join(userData, 'shared-mcp') }
}

beforeEach(() => {
  logger.warn.mockClear()
})

describe('the keychain move record (ADR 0090)', () => {
  it('reads as empty, quietly, before anything was moved', async () => {
    const locations = await locationsWithRecord()

    await expect(runPlatformEffect(readKeychainSecretMoveRecord(locations))).resolves.toEqual(
      EMPTY_RECORD,
    )
    expect(logger.warn).not.toHaveBeenCalled()
  })

  it.each([
    ['cut short', '{"version": 1, "moved": {'],
    ['of another shape', '{"version": 2, "moved": []}'],
  ])('logs a record %s and reads it as empty', async (_kind, record) => {
    const locations = await locationsWithRecord(record)

    await expect(runPlatformEffect(readKeychainSecretMoveRecord(locations))).resolves.toEqual(
      EMPTY_RECORD,
    )
    expect(logger.warn).toHaveBeenCalledWith(
      expect.stringContaining('keychain move record cannot be read'),
      expect.objectContaining({
        file: path.join(locations.userData, KEYCHAIN_SECRET_MOVE_RECORD_NAME),
      }),
    )
  })
})
