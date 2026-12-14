import { readFileSync } from 'node:fs'
import { isCoveredFile, PENDING_LIST_FILE } from '../oxlint/rules/main-node-builtins.ts'
import type { Violation } from './violation'

const PENDING_URL = new URL('../main-node-builtin-pending.json', import.meta.url)

/**
 * The production files under src/main that still import a refused Node built-in (ADR 0083). Lint
 * reports a listed file that no longer needs its entry; this check reports what lint cannot see:
 * an entry for a file that is gone, or one the rule does not cover.
 */
export function readMainNodeBuiltinPending() {
  const parsed: unknown = JSON.parse(readFileSync(PENDING_URL, 'utf8'))
  if (!Array.isArray(parsed) || !parsed.every((entry) => typeof entry === 'string')) {
    throw new Error(`${PENDING_LIST_FILE} must contain a JSON array of file paths`)
  }
  return parsed
}

export function collectMainNodeBuiltinPendingViolations(
  repositoryFiles: ReadonlySet<string>,
  pending: readonly string[],
) {
  const violations: Violation[] = []
  const sorted = [...pending].sort()
  if (new Set(pending).size !== pending.length) {
    violations.push({ file: PENDING_LIST_FILE, message: 'Pending files must be unique.' })
  }
  if (pending.some((entry, index) => entry !== sorted[index])) {
    violations.push({ file: PENDING_LIST_FILE, message: 'Pending files must be sorted.' })
  }
  for (const entry of pending) {
    if (!isCoveredFile(entry) || !/\.tsx?$/u.test(entry)) {
      violations.push({
        file: PENDING_LIST_FILE,
        message: 'A pending file is a production TS/TSX file under src/main, outside the tests.',
        detail: entry,
      })
      continue
    }
    if (!repositoryFiles.has(entry)) {
      violations.push({
        file: PENDING_LIST_FILE,
        message: 'Remove the entry of a file that no longer exists.',
        detail: entry,
      })
    }
  }
  return violations
}

/** The cross-file rule `check-repository-standards.ts` runs when a main file or the list changes. */
export const mainNodeBuiltinPendingRule = {
  trigger: (file: string) => file.startsWith('src/main/') || file === PENDING_LIST_FILE,
  collect: ({ present }: { readonly present: ReadonlySet<string> }) =>
    collectMainNodeBuiltinPendingViolations(present, readMainNodeBuiltinPending()),
}
