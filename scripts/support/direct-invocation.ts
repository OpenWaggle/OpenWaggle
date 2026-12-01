import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

/** The file at `file` with every symlink and, on Windows, every 8.3 short name resolved. */
function realPath(file: string) {
  try {
    return fs.realpathSync.native(file)
  } catch {
    return undefined
  }
}

/**
 * Whether the module at `moduleUrl` (its `import.meta.url`) is the script the runtime was started
 * with, rather than a module another script imports. Node keeps `process.argv[1]` as typed but
 * resolves symlinks in `import.meta.url`, so a script started through a symlinked directory (macOS
 * `/tmp`, a symlinked checkout) or a Windows short name compares unequal by URL. Both sides are
 * compared after resolving the real path. `import.meta.main` is no substitute in a script that is
 * bundled: Bun's bundler rewrites it to a check that is true in every module of an ES bundle.
 */
export function isInvokedDirectly(moduleUrl: string, argv: readonly string[] = process.argv) {
  const script = argv[1]
  if (script === undefined || !moduleUrl.startsWith('file:')) return false
  const modulePath = fileURLToPath(moduleUrl)
  if (path.resolve(modulePath) === path.resolve(script)) return true
  // Only when both resolve: a path that no longer exists compares as typed, above.
  const [realModule, realScript] = [realPath(modulePath), realPath(script)]
  return realModule !== undefined && realModule === realScript
}

/**
 * Runs `main` when the module at `moduleUrl` is the script the runtime was started with
 * (`isInvokedDirectly`). A failure prints its message and sets a failing exit code.
 */
export function runWhenInvokedDirectly(moduleUrl: string, main: () => Promise<void>) {
  if (!isInvokedDirectly(moduleUrl)) return
  void main().catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : String(error))
    process.exitCode = 1
  })
}
