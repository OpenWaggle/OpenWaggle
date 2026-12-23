import * as Effect from 'effect/Effect'
import { type OpenedTerminal, openLinePrompt } from '../terminal-io/terminal-io'
import { hostStopped } from './host-stop'
import {
  isManagedCliShim,
  renderStandaloneCliShim,
  type ServerSystem,
  SYSTEMD_SERVICE_NAME,
} from './systemd-service'
import { linuxInstallPaths } from './linux-install-paths'

const SHIM_FILE_MODE = 0o755

export async function askPromptLine(terminal: OpenedTerminal | null, question: string) {
  if (!terminal) return null
  const prompt = openLinePrompt(terminal)
  try {
    const answer = await prompt.askLine(question)
    return answer.kind === 'line' ? answer.text.trim().toLowerCase() : null
  } finally {
    prompt.close()
  }
}

export async function askConfirm(
  terminal: OpenedTerminal | null,
  question: string,
  defaultYes: boolean,
) {
  const trimmed = await askPromptLine(terminal, question)
  if (trimmed === null) return terminal === null ? defaultYes : false
  return trimmed === '' ? defaultYes : trimmed === 'y' || trimmed === 'yes'
}

export async function askDesktopServiceHandoff(terminal: OpenedTerminal | null) {
  const trimmed = await askPromptLine(
    terminal,
    `${SYSTEMD_SERVICE_NAME} uses the desktop app's Session Host. Install the standalone Host tarball so the service keeps running [i], or turn the service off [o] (default)? `,
  )
  return trimmed === 'i' || trimmed === 'install' ? ('install' as const) : ('off' as const)
}

/** An absolute POSIX path with its `.` and `..` parts resolved. */
function resolvePosixPath(absolute: string) {
  const parts: string[] = []
  for (const part of absolute.split('/')) {
    if (part === '..') {
      parts.pop()
      continue
    }
    if (part !== '' && part !== '.') parts.push(part)
  }
  return `/${parts.join('/')}`
}

/** The folders `--purge-data` deletes: the app data folder and OpenWaggle's cache folder. */
function purgeTargets(system: ServerSystem) {
  return [system.userDataDir, system.join(system.xdgCacheHome, 'openwaggle')]
}

/** The lexical form of an absolute path and, when it exists, its real path with links followed. */
async function pathForms(system: ServerSystem, absolute: string) {
  const real = await Effect.runPromise(system.realPath(absolute))
  const forms = [resolvePosixPath(absolute)]
  if (real?.startsWith('/')) forms.push(resolvePosixPath(real))
  return forms
}

/** Every form of each folder, its written path and its real path. */
async function allPathForms(system: ServerSystem, folders: readonly string[]) {
  return (await Promise.all(folders.map((folder) => pathForms(system, folder)))).flat()
}

/**
 * Refuses to purge a folder that holds more than OpenWaggle's app data: an empty or relative
 * path, the root folder, the home folder or a folder above it, or a folder that is, holds or lies
 * inside `~/.openwaggle` or `~/.pi`, which a purge keeps. `OPENWAGGLE_USER_DATA_DIR` can name any
 * of them, directly or through a symbolic link, so both the path as written and its real path
 * count.
 */
export async function assertSafePurgeTargets(system: ServerSystem) {
  const home = system.homeDir.startsWith('/') ? resolvePosixPath(system.homeDir) : null
  const [homeForms, keptForms] =
    home === null
      ? [[], []]
      : await Promise.all([
          allPathForms(system, [home]),
          allPathForms(system, [`${home}/.openwaggle`, `${home}/.pi`]),
        ])
  const holds = (form: string, folder: string) => folder === form || folder.startsWith(`${form}/`)
  const targets = await Promise.all(
    purgeTargets(system).map(async (target) => ({
      target,
      forms: target.startsWith('/') ? await pathForms(system, target) : null,
    })),
  )
  for (const { target, forms } of targets) {
    const unsafe =
      home === null ||
      forms === null ||
      forms.some(
        (form) =>
          form === '/' ||
          homeForms.some((folder) => holds(form, folder)) ||
          keptForms.some((folder) => holds(form, folder) || form.startsWith(`${folder}/`)),
      )
    if (unsafe) {
      throw new Error(
        `Refusing to delete ${target || '(an empty path)'} with --purge-data: it is not a folder of OpenWaggle's own data. Check OPENWAGGLE_USER_DATA_DIR and XDG_CACHE_HOME. Nothing was removed.`,
      )
    }
  }
}

export async function confirmPurgeDataIfNeeded(
  system: ServerSystem,
  willPurge: boolean,
  yes: boolean,
  terminal: OpenedTerminal | null,
  log: (line: string) => void,
) {
  if (!willPurge) return true
  await assertSafePurgeTargets(system)
  if (yes) return true
  const confirmed = await askConfirm(
    terminal,
    `Permanently delete all Sessions, settings, and app data in ${system.userDataDir}? [y/N] `,
    false,
  )
  if (!confirmed) log('Uninstall cancelled; no app data was removed.')
  return confirmed
}

export async function removeManagedCliShimIfOwned(system: ServerSystem, removedPaths: string[]) {
  const paths = linuxInstallPaths(system)
  const content = await Effect.runPromise(system.readFile(paths.cliShimPath))
  if (isManagedCliShim(content)) {
    await Effect.runPromise(system.removePath(paths.cliShimPath))
    removedPaths.push(paths.cliShimPath)
  }
}

export async function writeManagedStandaloneShimIfSafe(system: ServerSystem, launcherPath: string) {
  const paths = linuxInstallPaths(system)
  const existing = await Effect.runPromise(system.readFile(paths.cliShimPath))
  if (existing !== null && !isManagedCliShim(existing)) return
  await Effect.runPromise(
    system.writeFile(paths.cliShimPath, renderStandaloneCliShim(launcherPath), SHIM_FILE_MODE),
  )
}

export async function removeExistingPaths(
  system: ServerSystem,
  candidates: readonly string[],
  removedPaths: string[],
) {
  const existing = await Promise.all(
    candidates.map(async (target) => ({
      target,
      exists: await Effect.runPromise(system.exists(target)),
    })),
  )
  const present = existing.filter((entry) => entry.exists).map((entry) => entry.target)
  await Promise.all(present.map((target) => Effect.runPromise(system.removePath(target))))
  removedPaths.push(...present)
}

export async function purgeAppDataDirectories(system: ServerSystem, removedPaths: string[]) {
  await assertSafePurgeTargets(system)
  await removeExistingPaths(system, purgeTargets(system), removedPaths)
}

const STOP_REFUSAL_MESSAGES: Readonly<Record<string, string>> = {
  cancelled: 'Uninstall cancelled because active agent runs are still working.',
  'desktop-open': 'OpenWaggle desktop app is currently open. Quit it, then run uninstall again.',
  'timed-out':
    'The Session Host did not stop in time. Wait for its work to finish, then run uninstall again.',
  replaced:
    'Another OpenWaggle process restarted the Session Host. Close it, then run uninstall again.',
}

export async function stopHostSafely(
  stopHost: (options: { readonly ifIdle: boolean }) => Promise<string>,
  ifIdle: boolean,
  log: (line: string) => void,
) {
  let state: string
  try {
    state = await stopHost({ ifIdle })
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error)
    log(`Could not stop the Session Host (${detail}). Stop it first, then run uninstall again.`)
    return false
  }
  if (hostStopped(state)) return true
  log(
    STOP_REFUSAL_MESSAGES[state] ??
      `Could not stop the Session Host (state: ${state || 'unknown'}). Stop it first, then run uninstall again.`,
  )
  return false
}
