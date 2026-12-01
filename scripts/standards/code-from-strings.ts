import { withoutCommentLines } from './comment-stripping'
import type { Violation } from './violation'

/**
 * Two ways code ends up running from something other than a typed module the build checks:
 *
 * - A worker started from source text: `new Worker(source, { eval: true })` or a `data:` URL
 *   module. Worker code is a typed entry the main build emits (scripts/vite/main-worker-entries.ts)
 *   and starts by path (.agents/standards.md, Electron runtime).
 * - A script's hand-written "am I the script being run?" check against `process.argv[1]`, in any of
 *   the shapes scripts had (`pathToFileURL(argv[1])`, `argv[1] === fileURLToPath(...)`,
 *   `path.resolve`, `endsWith`). Each is false when the script is started through a symlink or a
 *   Windows short name, so the script exits 0 having done nothing: a gate that passes without
 *   running. scripts/support/direct-invocation.ts resolves both sides, so a script reads
 *   `process.argv[1]` only there.
 */
const CODE_FILE = /\.(?:[cm]?[jt]s|tsx)$/u
const CHECKED_ROOTS = ['src/', 'scripts/', 'packages/']

const EVAL_WORKER = /\beval\s*:\s*true\b/u
const DATA_URL_MODULE = /\bnew\s+(?:Worker|URL)\s*\(\s*["'`]data:/u
const SCRIPT_PATH_ARGUMENT = /\bprocess\.argv\s*(?:\?\.)?\[\s*1\s*\]/u

/**
 * Scripts that may read `process.argv[1]`: the helper, and the Pi bundle smoke entry, which finds
 * the files bundled beside it from its own path and never decides whether to run from it.
 */
const SCRIPT_PATH_READERS = new Set([
  'scripts/support/direct-invocation.ts',
  'scripts/support/pi-main-bundle-smoke-entry.ts',
])

function isCheckedCode(file: string) {
  return (
    CODE_FILE.test(file) &&
    CHECKED_ROOTS.some((root) => file.startsWith(root)) &&
    !file.includes('__tests__') &&
    !file.includes('/node_modules/')
  )
}

export function collectCodeFromStringsViolations(file: string, contents: string) {
  const normalized = file.replaceAll('\\', '/')
  if (!isCheckedCode(normalized)) return []
  const source = withoutCommentLines(contents)
  const violations: Violation[] = []
  if (EVAL_WORKER.test(source) || DATA_URL_MODULE.test(source)) {
    violations.push({
      file: normalized,
      message:
        'Never run a worker from source text (the eval option or a data: URL). Write a typed worker entry, add it to MAIN_WORKER_ENTRIES (scripts/vite/main-worker-entries.ts) and start it by path with its values in workerData.',
    })
  }
  if (
    normalized.startsWith('scripts/') &&
    !SCRIPT_PATH_READERS.has(normalized) &&
    SCRIPT_PATH_ARGUMENT.test(source)
  ) {
    violations.push({
      file: normalized,
      message:
        'A script that checks its own path argument (argv[1]) to decide whether to run is false through a symlink, so it exits 0 without running. Use isInvokedDirectly or runWhenInvokedDirectly (scripts/support/direct-invocation.ts).',
    })
  }
  return violations
}
