import { existsSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  installLinuxSessionBusEnvironment,
  prepareProfileDirectories,
  SESSION_DATA_DIRECTORY_NAME,
} from '../profile-directories'

const REPAIR_MARKER_FILENAME = '.openwaggle-dips-repair-v1'
const DIPS_FILENAMES = ['DIPS', 'DIPS-wal', 'DIPS-shm'] as const

const tempDirectories: string[] = []

function createUserDataDirectory() {
  const directory = mkdtempSync(join(tmpdir(), 'openwaggle-boot-profile-'))
  tempDirectories.push(directory)
  return directory
}

afterEach(async () => {
  await Promise.all(
    tempDirectories.splice(0).map((directory) => rm(directory, { force: true, recursive: true })),
  )
})

describe('prepareProfileDirectories', () => {
  it("creates the profile and Chromium's profile under it, and records the one-time repair", () => {
    const userDataPath = join(createUserDataDirectory(), 'nested', 'OpenWaggle')
    const sessionDataPath = join(userDataPath, SESSION_DATA_DIRECTORY_NAME)

    prepareProfileDirectories(() => userDataPath)

    expect(existsSync(sessionDataPath)).toBe(true)
    expect(existsSync(join(sessionDataPath, REPAIR_MARKER_FILENAME))).toBe(true)
  })

  it('repairs existing Chromium DIPS files once for existing profiles', () => {
    const userDataPath = createUserDataDirectory()
    const sessionDataPath = join(userDataPath, SESSION_DATA_DIRECTORY_NAME)
    mkdirSync(sessionDataPath, { recursive: true })
    for (const filename of DIPS_FILENAMES) {
      writeFileSync(join(sessionDataPath, filename), 'corrupt')
    }

    prepareProfileDirectories(() => userDataPath)

    for (const filename of DIPS_FILENAMES) {
      expect(existsSync(join(sessionDataPath, filename))).toBe(false)
    }
    expect(existsSync(join(sessionDataPath, REPAIR_MARKER_FILENAME))).toBe(true)
  })

  it('does not delete Chromium DIPS files again after the one-time repair marker exists', () => {
    const userDataPath = createUserDataDirectory()
    prepareProfileDirectories(() => userDataPath)
    const preservedDipsPath = join(userDataPath, SESSION_DATA_DIRECTORY_NAME, 'DIPS')
    writeFileSync(preservedDipsPath, 'healthy')

    prepareProfileDirectories(() => userDataPath)

    expect(existsSync(preservedDipsPath)).toBe(true)
  })

  it('leaves the start to fail where the profile is used when it cannot be resolved', () => {
    expect(() =>
      prepareProfileDirectories(() => {
        throw new Error("Failed to get 'userData' path")
      }),
    ).not.toThrow()
  })
})

// Linux only: elsewhere the session bus is not filled.
describe.runIf(process.platform === 'linux')('installLinuxSessionBusEnvironment', () => {
  it("fills the session bus from this user's runtime directory", () => {
    const runtimeDirectory = createUserDataDirectory()
    writeFileSync(join(runtimeDirectory, 'bus'), '')
    const environment: Record<string, string | undefined> = { XDG_RUNTIME_DIR: runtimeDirectory }

    installLinuxSessionBusEnvironment(environment)

    expect(environment).toHaveProperty(
      'DBUS_SESSION_BUS_ADDRESS',
      `unix:path=${runtimeDirectory}/bus`,
    )
  })
})
