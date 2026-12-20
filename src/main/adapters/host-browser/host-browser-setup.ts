import * as Effect from 'effect/Effect'
import { HOST_BROWSER_SANDBOX_VARIABLE } from './host-headless-browser-launch'
import {
  aptOffersPackage,
  HOST_BROWSER_DEBIAN_PACKAGES,
  HOST_BROWSER_FONT_PACKAGES,
  hostBrowserAppArmorProfile,
  hostBrowserAppArmorProfilePath,
  missingLibrariesFrom,
  USERNS_RESTRICTION_PATH,
} from './host-browser-setup-plan'

const ROOT_USER_ID = 0
const APT_GET = '/usr/bin/apt-get'

/** What `openwaggle browser setup` reads and runs on the host; tests pass a fake. */
export interface HostBrowserSetupSystem {
  readonly platform: NodeJS.Platform
  readonly userId: number | undefined
  /** `SUDO_USER`: set when a person ran the command through sudo. */
  readonly sudoUser: string | undefined
  readonly sandboxDisabled: boolean
  /** This Host's browser folder, the only one the AppArmor profile lets use Chrome's sandbox. */
  readonly browsersPath: string
  readonly exists: (path: string) => Effect.Effect<boolean>
  readonly readFile: (path: string) => Effect.Effect<string | null>
  /** Writes a temporary file the program's scope removes, and returns its path. */
  readonly writeTemporaryFile: (content: string) => Effect.Effect<string, Error>
  /** Runs a command with the terminal's input and output; resolves to its exit code. */
  readonly run: (command: string, args: readonly string[]) => Effect.Effect<number, Error>
  /** Runs a command and returns what it printed, or '' when it fails or is not there. */
  readonly capture: (command: string, args: readonly string[]) => Effect.Effect<string>
  /** The Chrome Headless Shell executables already downloaded into the Host browser folder. */
  readonly downloadedBrowsers: Effect.Effect<readonly string[]>
  readonly print: (line: string) => Effect.Effect<void>
}

export class HostBrowserSetupStepError extends Error {
  constructor(step: string, detail: string) {
    super(`Could not ${step}: ${detail}`)
    this.name = 'HostBrowserSetupStepError'
  }
}

interface HostBrowserSetupNeeds {
  readonly profile: boolean
  /** This user's AppArmor profile, which covers only their browser folder. */
  readonly profilePath: string
  readonly packages: readonly string[]
  /** Libraries a downloaded browser lacks, on a host without apt. */
  readonly libraries: readonly string[]
  readonly fonts: boolean
  readonly hasApt: boolean
}

const fontAvailable = (system: HostBrowserSetupSystem) =>
  system
    .capture('fc-match', ['--format=%{file}', 'sans-serif'])
    .pipe(Effect.map((font) => font.trim() !== ''))

const packageInstalled = (system: HostBrowserSetupSystem, name: string) =>
  system
    .capture('dpkg-query', ['-W', '-f=${db:Status-Status}', name])
    .pipe(Effect.map((status) => status.trim() === 'installed'))

/** The first name of each library apt does not have installed under any of its names. */
const missingPackages = (system: HostBrowserSetupSystem) =>
  Effect.filter(HOST_BROWSER_DEBIAN_PACKAGES, (names) =>
    Effect.map(
      Effect.forEach(names, (name) => packageInstalled(system, name)),
      (installed) => !installed.includes(true),
    ),
  )

const downloadedBrowserLibraries = (system: HostBrowserSetupSystem) =>
  Effect.gen(function* () {
    const missing = new Set<string>()
    for (const executable of yield* system.downloadedBrowsers) {
      const version = yield* system.capture(executable, ['--version'])
      const ldd = yield* system.capture('ldd', [executable])
      for (const library of missingLibrariesFrom(version, ldd)) missing.add(library)
    }
    return [...missing]
  })

const setupNeeds = (system: HostBrowserSetupSystem, userId: number) =>
  Effect.gen(function* () {
    const isRoot = userId === ROOT_USER_ID
    const restricted = (yield* system.readFile(USERNS_RESTRICTION_PATH))?.trim() === '1'
    const profilePath = hostBrowserAppArmorProfilePath(userId, system.browsersPath)
    const profileOnDisk = yield* system.exists(profilePath)
    const hasApt = yield* system.exists(APT_GET)
    return {
      // The kernel can lack a profile that is on disk (a host restored from an image), and only
      // root can read what is loaded, so root loads it again on every run.
      profile: restricted && (isRoot || !profileOnDisk),
      profilePath,
      packages: hasApt ? (yield* missingPackages(system)).map((names) => names[0]) : [],
      libraries: hasApt ? [] : yield* downloadedBrowserLibraries(system),
      fonts: !(yield* fontAvailable(system)),
      hasApt,
    } satisfies HostBrowserSetupNeeds
  })

function rootWarning(system: HostBrowserSetupSystem) {
  const rootAccount = system.userId === ROOT_USER_ID && (system.sudoUser ?? 'root') === 'root'
  if (!rootAccount || system.sandboxDisabled) return null
  return `This account is root, and the Session Host's headless browser does not run as root, because Chrome's sandbox cannot start as root. Run OpenWaggle as a regular user, or set ${HOST_BROWSER_SANDBOX_VARIABLE}=0 in the Session Host's environment to turn the sandbox off.`
}

/**
 * Through sudo, setup prepares root's app data folder and names its profile for root, not for the
 * person's own folder, which their Session Host uses.
 */
function sudoWarning(system: HostBrowserSetupSystem) {
  const sudoUser = system.sudoUser
  if (system.userId !== ROOT_USER_ID || sudoUser === undefined || sudoUser === 'root') return null
  return `This runs as root through sudo, so it sets up root's browser folder, not ${sudoUser}'s. Run \`openwaggle browser setup\` as ${sudoUser} without sudo: each step that needs root asks for sudo itself.`
}

/** Runs a step as root: itself as root, through sudo otherwise (sudo asks for the password). */
const runAsRoot = (
  system: HostBrowserSetupSystem,
  step: string,
  command: string,
  args: readonly string[],
) =>
  Effect.gen(function* () {
    const asRoot = system.userId === ROOT_USER_ID
    const exitCode = yield* system
      .run(asRoot ? command : 'sudo', asRoot ? args : ['--', command, ...args])
      .pipe(Effect.mapError((error) => new HostBrowserSetupStepError(step, error.message)))
    if (exitCode !== 0) {
      return yield* Effect.fail(
        new HostBrowserSetupStepError(step, `${command} exited with ${String(exitCode)}`),
      )
    }
  })

function describeNeeds(needs: HostBrowserSetupNeeds) {
  return [
    ...(needs.profile
      ? [
          `This host blocks the sandbox Chrome runs in (AppArmor on Ubuntu 23.10 and later). Setup loads an AppArmor profile at ${needs.profilePath} that allows it.`,
        ]
      : []),
    ...(needs.packages.length > 0
      ? [`The browser needs ${needs.packages.join(', ')}; setup installs them with apt-get.`]
      : []),
    ...(needs.fonts
      ? [
          `The browser needs fontconfig and a system font; setup installs ${HOST_BROWSER_FONT_PACKAGES.join(' and ')}.`,
        ]
      : []),
  ]
}

const installProfile = (system: HostBrowserSetupSystem, userId: number, profilePath: string) =>
  Effect.gen(function* () {
    // A profile already on disk may carry an administrator's edits, so it is loaded as it is.
    if (!(yield* system.exists(profilePath))) {
      const written = yield* system.writeTemporaryFile(
        hostBrowserAppArmorProfile(system.browsersPath, userId),
      )
      yield* runAsRoot(system, `write ${profilePath}`, 'install', [
        '-m',
        '0644',
        written,
        profilePath,
      ])
    }
    yield* runAsRoot(system, 'load the AppArmor profile', 'apparmor_parser', ['-r', profilePath])
    yield* system.print(`Loaded the AppArmor profile at ${profilePath}.`)
  })

/** The name apt offers for each missing library: the `t64` name where the release has it. */
const aptNames = (system: HostBrowserSetupSystem, packages: readonly string[]) =>
  Effect.forEach(packages, (first) => {
    const names = HOST_BROWSER_DEBIAN_PACKAGES.find((entry) => entry[0] === first) ?? [first]
    return Effect.findFirst(names, (name) =>
      system.capture('apt-cache', ['policy', name]).pipe(Effect.map(aptOffersPackage)),
    ).pipe(Effect.map((offered) => (offered._tag === 'Some' ? offered.value : first)))
  })

const installPackages = (system: HostBrowserSetupSystem, needs: HostBrowserSetupNeeds) =>
  Effect.gen(function* () {
    if (needs.packages.length === 0 && !needs.fonts) return
    yield* runAsRoot(system, 'refresh the package lists', 'apt-get', ['update'])
    const names = [
      ...(yield* aptNames(system, needs.packages)),
      ...(needs.fonts ? HOST_BROWSER_FONT_PACKAGES : []),
    ]
    yield* runAsRoot(system, "install the browser's libraries and fonts", 'apt-get', [
      'install',
      '-y',
      '--no-install-recommends',
      ...names,
    ])
    yield* system.print(`Installed ${names.join(', ')}.`)
  })

/**
 * `openwaggle browser setup` (ADR 0094): prepares a Linux host for the Session Host's headless
 * browser, which downloads itself on first use. It loads the AppArmor profile Chrome's sandbox
 * needs on Ubuntu 23.10 and later and installs the libraries and fonts the browser loads. A
 * regular user runs it; each step that needs root runs through sudo.
 */
export const runHostBrowserSetup = (
  system: HostBrowserSetupSystem,
  options: { readonly dryRun: boolean },
) =>
  Effect.gen(function* () {
    // Node has a user ID on every POSIX system, so only off Linux is there none.
    const userId = system.userId
    if (system.platform !== 'linux' || userId === undefined) {
      yield* system.print("Nothing to set up: the Session Host's browser runs as it is here.")
      return
    }
    const sudoNotice = sudoWarning(system)
    if (sudoNotice !== null) yield* system.print(sudoNotice)
    const needs = yield* setupNeeds(system, userId)
    const warning = rootWarning(system)
    if (!needs.profile && needs.packages.length === 0 && !needs.fonts) {
      if (needs.libraries.length > 0) {
        yield* system.print(
          `The browser is missing ${needs.libraries.join(', ')}. Install them with this host's package manager, then run this again.`,
        )
        return
      }
      yield* system.print(warning ?? "This host is ready for the Session Host's browser.")
      return
    }
    for (const line of describeNeeds(needs)) yield* system.print(line)
    if (options.dryRun) {
      yield* system.print('Nothing was changed (--dry-run).')
      return
    }
    if (needs.profile) yield* installProfile(system, userId, needs.profilePath)
    if (!needs.hasApt && needs.fonts) {
      yield* system.print(
        "Install fontconfig and a system font with this host's package manager, then run this again.",
      )
      return
    }
    yield* installPackages(system, needs)
    yield* system.print(warning ?? "This host is ready for the Session Host's browser.")
  })
