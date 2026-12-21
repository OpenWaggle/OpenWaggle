import { topLevelCliUsage } from './top-level-cli-usage'

/** The desktop app's routes and its updater, which the standalone build does not have. */
const DESKTOP_ONLY_LINE = /Open the desktop app|^ {2}update /u
const DESKTOP_COMMAND_ROUTE = 'Run a command without opening the desktop app'
/** The desktop help's way to turn usage statistics off: its first line, and the paragraph's end. */
const DESKTOP_STATISTICS_OFF = "Turn them off with the switch in the desktop app's Settings."
/**
 * A server has no desktop app on it, so its help names what it has: the environment variable,
 * which a service Host reads from its service's environment.
 */
const STANDALONE_STATISTICS_OFF = `DO_NOT_TRACK=1 turns them off for the processes started with it, including a
Session Host that such a command starts. A Session Host that is already
running keeps its own environment, so a service Host needs DO_NOT_TRACK=1 in
its service's environment.`

/**
 * The help of the standalone Session Host for Linux servers (ADR 0095): the desktop app's, without
 * the window routes it cannot open and the updater it does not have yet, and with usage
 * statistics turned off by the environment, not the desktop app's Settings. Kept out of
 * `top-level-cli-usage.ts`, which the desktop app's boot shim compiles on every launch.
 */
export function standaloneCliUsage(version: string) {
  const usage = topLevelCliUsage(version)
    .split('\n')
    .filter((line) => !DESKTOP_ONLY_LINE.test(line))
    .map((line) => line.replace(DESKTOP_COMMAND_ROUTE, 'Run a command'))
    .join('\n')
  const start = usage.indexOf(DESKTOP_STATISTICS_OFF)
  const end = usage.indexOf('\n\n', start)
  if (start === -1 || end === -1) return usage
  return `${usage.slice(0, start)}${STANDALONE_STATISTICS_OFF}${usage.slice(end)}`
}
