import type { ChildScriptRuntimeShape } from '../../ports/desktop-shell/child-runtime'

/**
 * The Host's own runtime starts its child scripts: `process.execPath` with the emitted entry's
 * path. A Host the desktop app starts is Electron's binary in Node mode (ADR 0084), whose children
 * need `ELECTRON_RUN_AS_NODE=1` again to run as Node; a Host on Node needs nothing.
 */
export function makeNodeChildScriptRuntime(input: {
  readonly executablePath: string
  readonly electronVersion: string | undefined
}) {
  const runtime: ChildScriptRuntimeShape = {
    executable: () => input.executablePath,
    script: (entryPath) => entryPath,
    environment: (environment) =>
      input.electronVersion === undefined
        ? { ...environment }
        : { ...environment, ELECTRON_RUN_AS_NODE: '1' },
  }
  return runtime
}
