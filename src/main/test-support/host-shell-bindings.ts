import { readFileSync } from 'node:fs'
import { rm } from 'node:fs/promises'
import path from 'node:path'
import { beforeAll } from 'vitest'
import { readLiveEnv } from '../env'
import { bindHostAppLifecycle } from '../host-shell/app-lifecycle'
import { bindHostAppPaths } from '../host-shell/app-paths'
import { bindCommandProcess } from '../host-shell/command-process'
import { bindHostDesktopUi } from '../host-shell/desktop-ui'
import { bindHostErrorReporterSdk } from '../host-shell/error-reporter-sdk'
import { bindHostInstanceLock } from '../host-shell/instance-lock'
import { bindHostNetworkFetch } from '../host-shell/network-fetch'
import { bindHostOsShell } from '../host-shell/os-shell'

/**
 * Every test file starts with the Host shell (ADR 0090) bound over the file's own temporary
 * profile (`isolate-user-home.ts`), with doubles for what would leave it (the trash, the
 * desktop). A test that needs another answer binds its own adapter; the child script runtime is
 * `child-script-sources.ts`.
 */
const REPOSITORY_ROOT = path.resolve(__dirname, '../../..')
const packageJson: unknown = JSON.parse(
  readFileSync(path.join(REPOSITORY_ROOT, 'package.json'), 'utf8'),
)
function packageVersion(value: unknown) {
  if (typeof value === 'object' && value !== null && 'version' in value) {
    if (typeof value.version === 'string') return value.version
  }
  throw new Error('The repository package.json has no version.')
}
const version = packageVersion(packageJson)

function userData() {
  const directory = readLiveEnv().OPENWAGGLE_USER_DATA_DIR
  if (!directory) throw new Error('isolate-user-home.ts must run before host-shell-bindings.ts.')
  return directory
}

/** What a test may set instead of the defaults; each call starts from the defaults again. */
export interface HostShellTestIdentity {
  readonly version?: string
  readonly isPackaged?: boolean
  readonly userData?: () => string
  readonly logs?: () => string
  readonly appRoot?: string
  /** The process's switches: a name maps to its value (`''` for a switch with none). */
  readonly switches?: Readonly<Record<string, string>>
}

function testPaths(
  readUserData: () => string,
  identity: Pick<HostShellTestIdentity, 'logs' | 'appRoot'> = {},
) {
  return {
    userData: readUserData,
    logs: identity.logs ?? (() => path.join(readUserData(), 'logs')),
    appRoot: () => identity.appRoot ?? REPOSITORY_ROOT,
  }
}

/** Whether the test file bound its own identity, which a mocked `electron` then leaves alone. */
let identityBoundByTest = false

/** Binds the build identity and Host state root a test asserts on. */
export function bindHostShellIdentityForTest(identity: HostShellTestIdentity = {}) {
  identityBoundByTest = true
  bindHostAppPaths(testPaths(identity.userData ?? userData, identity))
  const switches = identity.switches ?? {}
  bindHostAppLifecycle({
    version: () => identity.version ?? version,
    isPackaged: () => identity.isPackaged ?? false,
    commandLine: {
      hasSwitch: (name) => switches[name] !== undefined,
      getSwitchValue: (name) => switches[name] ?? '',
    },
  })
}

bindHostShellIdentityForTest()
identityBoundByTest = false

/**
 * What the desktop shell answers, or the default when it cannot: the `electron` package in Node is
 * only a path, and a mock throws for a member it does not define. A test's own error is thrown.
 */
function fromDesktopShell<Value>(
  read: () => Value,
  accept: (value: unknown) => value is Value,
  fallback: () => Value,
) {
  let value: unknown
  try {
    value = read()
  } catch {
    return fallback()
  }
  return accept(value) ? value : fallback()
}

const isText = (value: unknown) => typeof value === 'string'
const isFlag = (value: unknown) => typeof value === 'boolean'

/**
 * Whether this test file mocks `electron` (`electron-api-presence.ts`); a mock that refuses to load
 * counts as one, as its file keeps the defaults anyway.
 */
export async function electronIsMocked(
  load: () => Promise<{ readonly electronApiPresent: () => boolean }> = () =>
    import('../adapters/electron/electron-api-presence'),
) {
  try {
    return (await load()).electronApiPresent()
  } catch {
    return true
  }
}

/**
 * A test file that mocks `electron`, or a desktop shell module, reads the Host shell through the
 * desktop shell, as the desktop app binds it (`host-shell-electron.ts`): the state root and build
 * identity, unless the file binds its own, and the trash. Loaded once the file has registered its
 * mocks, so the mocked module is the one read; what it does not define keeps the default.
 */
beforeAll(async () => {
  // Most files mock nothing: `electron` in Node is only its path, and loading the desktop shell
  // for each of them only costs time, which under load ran past the hook's timeout.
  if (!(await electronIsMocked())) return
  // A file whose mock refuses Electron keeps the defaults: it proves it never loads it.
  const desktopShell = await Promise.all([
    import('../desktop-shell/app-paths'),
    import('../desktop-shell/app-lifecycle'),
    import('../desktop-shell/os-shell'),
  ]).catch(() => undefined)
  if (!desktopShell) return
  const [{ appPaths }, { appLifecycle }, { osShell }] = desktopShell
  // A command then runs in Electron's process, as the desktop app's binary runs it.
  const electronProcess = await import('../desktop-shell/electron-command-process').catch(
    () => undefined,
  )
  if (electronProcess) bindCommandProcess(electronProcess.electronCommandProcess)
  if (!identityBoundByTest) {
    const defaults = testPaths(userData)
    bindHostAppPaths({
      userData: () => fromDesktopShell(() => appPaths.userData(), isText, defaults.userData),
      logs: () => fromDesktopShell(() => appPaths.logs(), isText, defaults.logs),
      appRoot: () => fromDesktopShell(() => appPaths.appRoot(), isText, defaults.appRoot),
    })
    bindHostAppLifecycle({
      version: () =>
        fromDesktopShell(
          () => appLifecycle.version(),
          isText,
          () => version,
        ),
      isPackaged: () =>
        fromDesktopShell(
          () => appLifecycle.isPackaged(),
          isFlag,
          () => false,
        ),
      commandLine: {
        hasSwitch: (name) =>
          fromDesktopShell(
            () => appLifecycle.commandLine.hasSwitch(name),
            isFlag,
            () => false,
          ),
        getSwitchValue: (name) =>
          fromDesktopShell(
            () => appLifecycle.commandLine.getSwitchValue(name),
            isText,
            () => '',
          ),
      },
    })
  }
  bindHostOsShell({
    trashItem: (targetPath) =>
      fromDesktopShell(
        () => osShell.trashItem(targetPath),
        (value) => value instanceof Promise,
        () => rm(targetPath, { recursive: true }),
      ),
  })
})
// Moving to the real trash would leave the temporary profile, so a trashed item is removed.
bindHostOsShell({ trashItem: (targetPath) => rm(targetPath, { recursive: true }) })
// The desktop app's SDK, loaded on use so a test's mock of it is the one started.
bindHostErrorReporterSdk({
  start: async (input) =>
    (
      await import('../adapters/electron/error-reporting/sentry-main-error-reporter')
    ).startSentryMainErrorReporter(input),
})
// The Electron binding routes `net` too; a test of it binds the Electron adapter.
bindHostNetworkFetch({ guardExtensionEgress: () => undefined })
bindHostInstanceLock({
  hasSingleInstanceLock: () => false,
  requestSingleInstanceLock: () => true,
  releaseSingleInstanceLock: () => undefined,
})
// A command runs at once and no desktop app is open; a test that ends its process binds its own.
bindCommandProcess({
  ready: () => Promise.resolve(),
  exit: (code) => {
    throw new Error(`A test that ends its command process (code ${code}) binds its own.`)
  },
  onQuitRequest: () => () => undefined,
  desktopAppRunning: () => Promise.resolve(false),
})
// Nothing reaches the desktop from a test: a page resolves unopened, the rest refuse.
bindHostDesktopUi({
  openExternal: () => Promise.resolve(),
  openDesktopApp: () =>
    Promise.reject(new Error('A test that opens the desktop app binds its own desktop UI.')),
  showNativeNotification: () => null,
  removeDeliveredNativeNotification: () => undefined,
})
