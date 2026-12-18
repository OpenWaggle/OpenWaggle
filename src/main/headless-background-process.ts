import { launchDetachedProcess } from './boot/detached-process'
import { launchWindowsHeadlessProcess } from './windows-headless-process'

/**
 * Launch an OpenWaggle-owned process that is guaranteed not to create native UI.
 *
 * Unlike external applications, a headless authority such as the Session Host must remain
 * available during non-disruptive automation. Keeping detached process creation here makes that
 * exception explicit and preserves the repository's fail-closed desktop UI boundary.
 */
export function launchHeadlessBackgroundProcess(input: {
  readonly command: string
  readonly args: readonly string[]
  readonly environment: Readonly<Record<string, string | undefined>>
}) {
  if (process.platform === 'win32') return launchWindowsHeadlessProcess(input)
  return launchDetachedProcess(input)
}
