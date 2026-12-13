import type { ChildScriptRuntimeShape } from '../../ports/desktop-shell/child-runtime'

/**
 * Electron's own executable runs a script as Node when `ELECTRON_RUN_AS_NODE=1`, and reads it from
 * inside `app.asar`, so it runs each emitted entry where the build put it.
 */
export const electronChildScriptRuntime: ChildScriptRuntimeShape = {
  executable: () => process.execPath,
  script: (entryPath) => entryPath,
  environment: (environment) => ({ ...environment, ELECTRON_RUN_AS_NODE: '1' }),
}
