import { mkdtempSync, statSync, writeFileSync } from 'node:fs'
import { rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { type AppStoragePaths, configureAppStoragePaths } from '../session-data'
import {
  configureSessionScratchNamespace,
  sessionScratchRoot,
} from '../utils/session-scratch-directory'

const SESSION_DATA_DIRECTORY_NAME = 'session-data'

const tempDirectories: string[] = []

function createTempDirectory() {
  const tempDirectory = mkdtempSync(join(tmpdir(), 'openwaggle-session-data-'))
  tempDirectories.push(tempDirectory)
  return tempDirectory
}

function createAppPathManager(defaultUserDataPath: string | Error) {
  const recordedPaths = new Map<'userData' | 'sessionData' | 'logs', string>()

  return {
    appPathManager: {
      userData: () => {
        if (defaultUserDataPath instanceof Error) throw defaultUserDataPath
        return defaultUserDataPath
      },
      setUserData: (value) => recordedPaths.set('userData', value),
      setLogs: (value) => recordedPaths.set('logs', value),
      setWebProfileData: (value) => recordedPaths.set('sessionData', value),
    },
    getRecordedPath(name) {
      return recordedPaths.get(name)
    },
  } satisfies {
    readonly appPathManager: AppStoragePaths
    readonly getRecordedPath: (name: 'userData' | 'sessionData' | 'logs') => string | undefined
  }
}

afterEach(async () => {
  await Promise.all(
    tempDirectories
      .splice(0)
      .map((tempDirectory) => rm(tempDirectory, { force: true, recursive: true })),
  )
})

describe('configureAppStoragePaths', () => {
  it("fails a command's start at once with Node's error when the profile cannot be made", () => {
    const blocker = join(createTempDirectory(), 'not-a-folder')
    writeFileSync(blocker, '')
    const profile = join(blocker, 'profile')
    const { appPathManager } = createAppPathManager(profile)

    expect(() => configureAppStoragePaths(undefined, appPathManager)).toThrow(
      `ENOTDIR: not a directory, mkdir '${profile}'`,
    )
  })

  it('lets the desktop window start and fail where the profile is first used', () => {
    const blocker = join(createTempDirectory(), 'not-a-folder')
    writeFileSync(blocker, '')
    const { appPathManager, getRecordedPath } = createAppPathManager(join(blocker, 'profile'))

    expect(() =>
      configureAppStoragePaths(undefined, appPathManager, { profileFolders: 'best-effort' }),
    ).not.toThrow()
    expect(getRecordedPath('sessionData')).toBe(
      join(blocker, 'profile', SESSION_DATA_DIRECTORY_NAME),
    )
  })

  it('gives the process the scratch namespace of this profile, as the Host computes it', () => {
    const userDataPath = createTempDirectory()
    const { appPathManager } = createAppPathManager(userDataPath)
    const restore = configureSessionScratchNamespace('/some/other/profile')
    try {
      configureAppStoragePaths(undefined, appPathManager)
      const configured = sessionScratchRoot('/base')
      configureSessionScratchNamespace(userDataPath)

      // The GUI and the Host both derive it from the user-data directory, so images captured by
      // either side come from the same scratch directory.
      expect(configured).toBe(sessionScratchRoot('/base'))
    } finally {
      restore()
    }
  })

  // The DIPS repair is boot/__tests__/profile-directories.unit.test.ts's.
  it('records userData and sessionData paths on the app and creates both folders', () => {
    const userDataPath = join(createTempDirectory(), 'profile')
    const { appPathManager, getRecordedPath } = createAppPathManager(userDataPath)

    configureAppStoragePaths(undefined, appPathManager)

    const sessionDataPath = join(userDataPath, SESSION_DATA_DIRECTORY_NAME)
    expect(getRecordedPath('userData')).toBe(userDataPath)
    expect(getRecordedPath('sessionData')).toBe(sessionDataPath)
    expect(statSync(sessionDataPath).isDirectory()).toBe(true)
  })

  // QA and test runs point OPENWAGGLE_USER_DATA_DIR at a scratch profile; Electron's logs, and the
  // Host's log file under them, must not land in the real ~/Library/Logs/<app> meanwhile.
  it('keeps the logs of an overridden profile inside it', () => {
    const userDataPath = createTempDirectory()
    const { appPathManager, getRecordedPath } = createAppPathManager('/default/profile')

    configureAppStoragePaths(userDataPath, appPathManager)

    expect(getRecordedPath('logs')).toBe(join(userDataPath, 'logs'))
  })

  // On Windows Electron cannot resolve its default profile when the home folder has no
  // AppData\Roaming, as the scratch homes of QA and the nightly canary do. The app threw while it
  // loaded even though OPENWAGGLE_USER_DATA_DIR named a profile it could use (#579).
  it('uses an override when Electron cannot resolve its default profile', () => {
    const userDataPath = createTempDirectory()
    const { appPathManager, getRecordedPath } = createAppPathManager(
      new Error("Failed to get 'userData' path"),
    )

    configureAppStoragePaths(userDataPath, appPathManager)

    expect(getRecordedPath('userData')).toBe(userDataPath)
    expect(getRecordedPath('logs')).toBe(join(userDataPath, 'logs'))
    expect(getRecordedPath('sessionData')).toBe(join(userDataPath, SESSION_DATA_DIRECTORY_NAME))
  })

  it('still fails without an override when Electron cannot resolve its default profile', () => {
    const { appPathManager, getRecordedPath } = createAppPathManager(
      new Error("Failed to get 'userData' path"),
    )

    expect(() => configureAppStoragePaths(undefined, appPathManager)).toThrow(
      "Failed to get 'userData' path",
    )
    expect(getRecordedPath('userData')).toBeUndefined()
  })

  it("leaves Electron's own logs location for the default profile", () => {
    const userDataPath = createTempDirectory()
    const { appPathManager, getRecordedPath } = createAppPathManager(userDataPath)

    configureAppStoragePaths(undefined, appPathManager)

    expect(getRecordedPath('logs')).toBeUndefined()
  })

  // The GUI launches the Session Host with OPENWAGGLE_USER_DATA_DIR set to its own profile even
  // when that is the default one. Treating that as an override sent the Host's log on macOS to
  // ~/Library/Application Support/<app>/logs while the GUI's stayed in ~/Library/Logs/<app>, so
  // bug reports, which read the Host log beside the GUI's, never carried it (#442, #504).
  it('logs a Host launched with the default profile beside the GUI', () => {
    const userDataPath = createTempDirectory()
    const gui = createAppPathManager(userDataPath)
    const host = createAppPathManager(userDataPath)

    configureAppStoragePaths(undefined, gui.appPathManager)
    configureAppStoragePaths(`${userDataPath}/`, host.appPathManager)

    expect(host.getRecordedPath('logs')).toBe(gui.getRecordedPath('logs'))
    expect(host.getRecordedPath('userData')).toBe(gui.getRecordedPath('userData'))
  })
})
