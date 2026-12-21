import type { ChildScriptRuntimeShape } from '../ports/desktop-shell/child-runtime'
import { hasFunctions, hostShellSlot } from './host-shell-slot'

/**
 * The runtime that starts OpenWaggle's own child scripts. The desktop app binds Electron run as
 * Node; the standalone Host binds `nodeChildScriptRuntime` (its own `process.execPath`).
 */
const slot = hostShellSlot(
  'child script runtime',
  hasFunctions<ChildScriptRuntimeShape>('executable', 'script', 'environment'),
)

export const bindHostChildScriptRuntime = slot.bind

export const childScriptRuntime: ChildScriptRuntimeShape = {
  executable: () => slot.current().executable(),
  script: (entryPath) => slot.current().script(entryPath),
  environment: (environment) => slot.current().environment(environment),
}

/**
 * Whether this process runs on Electron, whose own scripts run as Node only with
 * `ELECTRON_RUN_AS_NODE`: the desktop app, its CLI and a Host it starts. The standalone build's
 * Node binds a runtime that sets nothing (ADR 0095).
 */
export function runsOnElectron() {
  return childScriptRuntime.environment({}).ELECTRON_RUN_AS_NODE !== undefined
}
