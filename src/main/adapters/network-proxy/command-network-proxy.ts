import { applyPiNetworkProxy } from './network-proxy-module'
import type { ShellProxyShape } from '../../ports/desktop-shell/shell-proxy'

const MS_PER_SECOND = 1_000

/** The one line a command writes when it goes on without the proxy. */
function warning(problem: string) {
  const sentence = /[.!?]$/u.test(problem) ? problem : `${problem}.`
  return `Warning: ${sentence} Requests go straight to the internet.\n`
}

/**
 * Applies Pi's proxy before an `openwaggle` command reaches the internet (ADR 0107). When it
 * cannot, or when it takes longer than `timeoutMs`, the command writes one warning line on stderr
 * and goes on: its stdout, JSON, error kinds and exit codes stay as they are.
 */
export async function applyCommandNetworkProxy(input: {
  readonly writeStderr: (text: string) => unknown
  readonly sessions?: ShellProxyShape
  readonly timeoutMs?: number
}) {
  const { timeoutMs } = input
  let timer: ReturnType<typeof setTimeout> | undefined
  const late =
    timeoutMs === undefined
      ? []
      : [
          new Promise<string>((resolve) => {
            timer = setTimeout(() => {
              resolve(`The proxy was not applied within ${timeoutMs / MS_PER_SECOND} seconds`)
            }, timeoutMs)
          }),
        ]
  const problem = await Promise.race([applyPiNetworkProxy(input.sessions), ...late]).finally(() =>
    clearTimeout(timer),
  )
  if (problem !== null) input.writeStderr(warning(problem))
}
