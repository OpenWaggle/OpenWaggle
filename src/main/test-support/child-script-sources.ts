import { existsSync } from 'node:fs'
import { bindHostChildScriptRuntime } from '../host-shell/child-runtime'
import type { ChildScriptRuntimeShape } from '../ports/desktop-shell/child-runtime'

/**
 * Tests run the main process from source, so no main build has emitted the child script entries
 * beside it: a starter's `path.join(__dirname, '<name>-entry.js')` names a file that does not
 * exist, next to the entry's TypeScript source `<name>-entry.ts`. Every test therefore gets the
 * Host shell's script runtime (ADR 0090) with one change: it runs that source, which Bun and
 * Node 24 strip the types of. The entries themselves run for real, as child processes; the
 * emitted files are started by scripts/__tests__/main-worker-entries.integration.test.ts and
 * packaged-app:smoke. A script run from source with no composition root that starts a child script
 * imports this module too (scripts/benchmark-session-embedding.ts).
 */
export const testChildScriptRuntime: ChildScriptRuntimeShape = {
  executable: () => process.execPath,
  script: (entryPath) => {
    const source = entryPath.replace(/\.c?js$/u, '.ts')
    if (!existsSync(source)) {
      throw new Error(`No TypeScript source beside the child script entry ${entryPath}.`)
    }
    return source
  },
  // The Electron shell's runtime, which the desktop app binds; Bun and Node ignore the variable.
  environment: (environment) => ({ ...environment, ELECTRON_RUN_AS_NODE: '1' }),
}
bindHostChildScriptRuntime(testChildScriptRuntime)
