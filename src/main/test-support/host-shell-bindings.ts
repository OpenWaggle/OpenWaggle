import { readFileSync } from 'node:fs'
import { rm } from 'node:fs/promises'
import path from 'node:path'
import { readLiveEnv } from '../env'
import { bindHostAppLifecycle } from '../host-shell/app-lifecycle'
import { bindHostAppPaths } from '../host-shell/app-paths'
import { bindHostDesktopUi } from '../host-shell/desktop-ui'
import { bindHostInstanceLock } from '../host-shell/instance-lock'
import { bindHostNetworkFetch } from '../host-shell/network-fetch'
import { bindHostOsShell } from '../host-shell/os-shell'

/**
 * Every test file starts with the Host shell (ADR 0084) bound over the file's own temporary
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

/** Binds the build identity and Host state root a test asserts on. */
export function bindHostShellIdentityForTest(identity: HostShellTestIdentity = {}) {
  const readUserData = identity.userData ?? userData
  bindHostAppPaths({
    userData: readUserData,
    logs: identity.logs ?? (() => path.join(readUserData(), 'logs')),
    appRoot: () => identity.appRoot ?? REPOSITORY_ROOT,
  })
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
// Moving to the real trash would leave the temporary profile, so a trashed item is removed.
bindHostOsShell({ trashItem: (targetPath) => rm(targetPath, { recursive: true }) })
// The Electron binding routes `net` too; a test of it binds the Electron adapter.
bindHostNetworkFetch({ guardExtensionEgress: () => undefined })
bindHostInstanceLock({
  hasSingleInstanceLock: () => false,
  requestSingleInstanceLock: () => true,
  releaseSingleInstanceLock: () => undefined,
})
// Nothing reaches the desktop from a test: a page resolves unopened, the rest refuse.
bindHostDesktopUi({
  openExternal: () => Promise.resolve(),
  showItemInFolder: () => {
    throw new Error('A test that reveals a file binds its own desktop UI.')
  },
  launchExternalApplication: () =>
    Promise.reject(new Error('A test that starts an application binds its own desktop UI.')),
  showNativeNotification: () => null,
  removeDeliveredNativeNotification: () => undefined,
})
