import { topLevelCliUsage } from './top-level-cli-usage'

/** The desktop app's routes and its updater, which the standalone build does not have. */
const DESKTOP_ONLY_LINE = /Open the desktop app|^ {2}update /u
const DESKTOP_COMMAND_ROUTE = 'Run a command without opening the desktop app'

/**
 * The help of the standalone Session Host for Linux servers (ADR 0095): the desktop app's, without
 * the window routes it cannot open and the updater it does not have yet. Kept out of
 * `top-level-cli-usage.ts`, which the desktop app's boot shim compiles on every launch.
 */
export function standaloneCliUsage(version: string) {
  return topLevelCliUsage(version)
    .split('\n')
    .filter((line) => !DESKTOP_ONLY_LINE.test(line))
    .map((line) => line.replace(DESKTOP_COMMAND_ROUTE, 'Run a command'))
    .join('\n')
}
