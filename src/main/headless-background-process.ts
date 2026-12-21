import { type DetachedProcessHandle, startDetachedProcess } from './boot/detached-process'
import { launchWindowsHeadlessProcess } from './windows-headless-process'

/**
 * Launch an OpenWaggle-owned process that is guaranteed not to create native UI.
 *
 * Unlike external applications, a headless authority such as the Session Host must remain
 * available during non-disruptive automation. Keeping detached process creation here makes that
 * exception explicit and preserves the repository's fail-closed desktop UI boundary.
 */
export async function launchHeadlessBackgroundProcess(input: {
  readonly command: string
  readonly args: readonly string[]
  readonly environment: Readonly<Record<string, string | undefined>>
}) {
  if (process.platform === 'win32') {
    await launchWindowsHeadlessProcess(input)
    // The PowerShell helper starts the process and exits, so this one never holds the process
    // and cannot see it exit: a Windows launch reports that it has not ended, and a caller waiting
    // for it to listen waits out its own deadline.
    return WINDOWS_UNFOLLOWED_PROCESS
  }
  return startDetachedProcess(input)
}

const WINDOWS_UNFOLLOWED_PROCESS: DetachedProcessHandle = { hasEnded: () => false }
