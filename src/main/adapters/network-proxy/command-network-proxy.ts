import { applyPiNetworkProxy } from './network-proxy-module'
import type { ShellProxyShape } from '../../ports/desktop-shell/shell-proxy'

/** The one line a command writes when it goes on without the proxy. */
function warning(problem: string) {
  const sentence = /[.!?]$/u.test(problem) ? problem : `${problem}.`
  return `Warning: ${sentence} Requests go straight to the internet.\n`
}

/**
 * Applies Pi's proxy before an `openwaggle` command reaches the internet (ADR 0107). When it
 * cannot, or when `bound` gives up on it, the command writes one warning line on stderr and goes
 * on: its stdout, JSON, error kinds and exit codes stay as they are.
 */
export async function applyCommandNetworkProxy(input: {
  readonly writeStderr: (text: string) => unknown
  readonly sessions?: ShellProxyShape
  readonly bound?: (applied: Promise<string | null>) => Promise<string | null>
}) {
  const applied = applyPiNetworkProxy(input.sessions)
  const problem = await (input.bound ? input.bound(applied) : applied)
  if (problem !== null) input.writeStderr(warning(problem))
}
