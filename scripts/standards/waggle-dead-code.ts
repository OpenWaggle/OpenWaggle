import { isRecord } from './records'
import { Schema } from '@shared/schema'
import { objectFields, unknownField } from '../support/object-fields'

/**
 * The Waggle scope of the production-only dead-code check (`scripts/check-waggle-dead-code.ts`):
 * the two Waggle packages, every app file that imports one of them, the desktop agent policy
 * modules under `src/main/agent/`, files in a `waggle/` or `waggle-run/` directory, and files whose
 * name contains Waggle outside `openwaggle`. Tests are never in scope. An unused export or member
 * named for Waggle counts in any app file, such as a re-export in a module whose name does not say
 * Waggle.
 */
const WAGGLE_PACKAGE_PATH = /^packages\/(?:pi-waggle|waggle-core)\//
const DESKTOP_AGENT_POLICY_PREFIX = 'src/main/agent/'
const WAGGLE_DIRECTORY = /(?:^|\/)waggle(?:-run)?\//
const WAGGLE_PACKAGE_IMPORT =
  /(?:from\s+|import\s*\(\s*)['"]@openwaggle\/(?:pi-waggle|waggle-core)(?:\/[^'"]*)?['"]/
/** Waggle in a file or symbol name, constants included, but not as part of OpenWaggle. */
const WAGGLE_SYMBOL_NAME = /(?<![Oo]pen|OPEN)(?:[Ww]aggle|WAGGLE)/
const TEST_PATH = /(?:^|\/)__tests__\/|\.test\.[cm]?tsx?$|(?:^|\/)test-(?:utils|support)(?:\/|\.)/

/**
 * The fallow report keys this check reads, and the report version they are read from. A fallow
 * upgrade that changes either fails the check instead of silently finding nothing.
 */
const FALLOW_REPORT_SCHEMA_VERSION = 11
const DEAD_CODE_KINDS = [
  'unused_files',
  'unused_exports',
  'unused_types',
  'unused_class_members',
  'unused_enum_members',
  'unused_dependencies',
  'type_only_dependencies',
  'test_only_dependencies',
  'unused_tagged_errors',
] as const

export interface WaggleDeadCodeFinding {
  readonly kind: string
  readonly path: string
  readonly name?: string
}

/** Whether a repository file, given its contents, belongs to the Waggle dead-code scope. */
export function isWaggleScopeFile(filePath: string, contents: string) {
  if (TEST_PATH.test(filePath)) return false
  if (WAGGLE_PACKAGE_PATH.test(filePath)) return true
  if (!filePath.startsWith('src/')) return false
  return (
    filePath.startsWith(DESKTOP_AGENT_POLICY_PREFIX) ||
    WAGGLE_DIRECTORY.test(filePath) ||
    WAGGLE_SYMBOL_NAME.test(filePath.slice(filePath.lastIndexOf('/') + 1)) ||
    WAGGLE_PACKAGE_IMPORT.test(contents)
  )
}

function findingName(issue: Readonly<Record<string, unknown>>) {
  // `name` is an unused tagged error's class.
  for (const key of ['export_name', 'member_name', 'package_name', 'name']) {
    const value = issue[key]
    if (typeof value === 'string') return value
  }
  return undefined
}

const fallowReportSchema = Schema.Struct({ schema_version: unknownField })
const fallowIssueSchema = Schema.Struct({ path: Schema.String })

function issueFinding(kind: WaggleDeadCodeFinding['kind'], issue: unknown) {
  const path = objectFields(fallowIssueSchema, issue)?.path
  if (!isRecord(issue) || path === undefined) throw new Error(`fallow ${kind} entry has no path.`)
  const name = findingName(issue)
  const finding: WaggleDeadCodeFinding = { kind, path, ...(name ? { name } : {}) }
  return finding
}

/** A Waggle-named symbol in production source is a finding wherever it lives. */
function isWaggleSymbol({ name, path }: WaggleDeadCodeFinding) {
  return (
    name !== undefined &&
    WAGGLE_SYMBOL_NAME.test(name) &&
    path.startsWith('src/') &&
    !TEST_PATH.test(path)
  )
}

/** The findings of a `fallow dead-code --format json` report in files of `scope`. */
export function waggleDeadCodeFindings(report: unknown, scope: ReadonlySet<string>) {
  if (!isRecord(report)) throw new Error('fallow did not return a JSON report object.')
  const { schema_version: schemaVersion } = objectFields(fallowReportSchema, report) ?? {}
  if (schemaVersion !== FALLOW_REPORT_SCHEMA_VERSION) {
    throw new Error(
      `fallow report schema ${String(schemaVersion)} is not ${String(FALLOW_REPORT_SCHEMA_VERSION)}; check the keys this check reads before updating it.`,
    )
  }
  const findings: WaggleDeadCodeFinding[] = []
  for (const kind of DEAD_CODE_KINDS) {
    const issues = report[kind]
    if (!Array.isArray(issues)) throw new Error(`fallow report has no ${kind} list.`)
    for (const issue of issues) {
      const finding = issueFinding(kind, issue)
      if (scope.has(finding.path) || isWaggleSymbol(finding)) findings.push(finding)
    }
  }
  return findings
}
