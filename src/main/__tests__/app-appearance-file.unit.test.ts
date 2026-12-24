import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

/** Whether reading the old desktop store's state fails, and what the module logged. */
const legacyRead = vi.hoisted(() => ({ fails: false, warnings: new Array<string>() }))

vi.mock('electron', () => ({}))
vi.mock('../session-host/legacy-database-file', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../session-host/legacy-database-file')>()
  return {
    ...actual,
    legacyDatabaseFileState: (file: string) =>
      legacyRead.fails
        ? Promise.reject(new Error('EACCES: permission denied'))
        : actual.legacyDatabaseFileState(file),
  }
})
vi.mock('../logger', () => ({
  createLogger: () => ({
    warn: (message: string) => legacyRead.warnings.push(message),
    info: () => undefined,
    error: () => undefined,
    debug: () => undefined,
  }),
}))

const { existingInstallAppearance } = await import('../app-appearance-file')

/** This process started a minute after the store was made, so the store counts as made before. */
const STARTED_AFTER_STORE_MS = 60_000

let userData = ''

beforeEach(async () => {
  userData = await mkdtemp(path.join(tmpdir(), 'app-appearance-file-'))
  legacyRead.fails = false
  legacyRead.warnings.length = 0
  await writeFile(path.join(userData, 'openwaggle.db'), 'SQLite format 3')
})

afterEach(async () => {
  await rm(userData, { recursive: true, force: true })
})

// ADR 0105: with no saved choice, an install from before the switch keeps Dark.
describe('the install an old desktop store shows', () => {
  it('keeps Dark for an install whose old store holds data', async () => {
    await expect(
      existingInstallAppearance(userData, Date.now() + STARTED_AFTER_STORE_MS),
    ).resolves.toBe('dark')
  })

  it('counts no old store when its state cannot be read, logs it, and follows the system', async () => {
    legacyRead.fails = true

    await expect(
      existingInstallAppearance(userData, Date.now() + STARTED_AFTER_STORE_MS),
    ).resolves.toBeNull()
    expect(legacyRead.warnings).toEqual(['The old desktop store could not be read'])
  })
})
