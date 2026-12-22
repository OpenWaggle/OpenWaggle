import * as Effect from 'effect/Effect'
import { type OpenedTerminal, openLinePrompt } from '../terminal-io/terminal-io'
import {
  isManagedCliShim,
  linuxInstallPaths,
  type ServerSystem,
  SYSTEMD_SERVICE_NAME,
} from './systemd-service'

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

export async function confirmPurgeDataIfNeeded(
  system: ServerSystem,
  willPurge: boolean,
  yes: boolean,
  terminal: OpenedTerminal | null,
  log: (line: string) => void,
) {
  if (!willPurge || yes) return true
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
  const cacheDir = system.join(system.xdgCacheHome, 'openwaggle')
  await removeExistingPaths(system, [system.userDataDir, cacheDir], removedPaths)
}

export async function stopHostSafely(
  stopHost: (options: { readonly ifIdle: boolean }) => Promise<string>,
  ifIdle: boolean,
  log: (line: string) => void,
) {
  const state = await stopHost({ ifIdle }).catch(() => 'not-running')
  if (state === 'cancelled') {
    log('Uninstall cancelled because active agent runs are still working.')
    return false
  }
  if (state === 'desktop-open') {
    log('OpenWaggle desktop app is currently open. Quit it, then run uninstall again.')
    return false
  }
  return true
}
