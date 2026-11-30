/**
 * Coverage uniqueness (.agents/standards.md, Testing): the statements and branch arms each test
 * file covers, folded into an index that tells, for every unit, whether no file, one file (which) or several cover it.
 *
 * A unit is `src/file.ts:line:column` for a statement and `src/file.ts:line:column#arm` for a
 * branch arm, in source coordinates, from a v8 `coverage-final.json` (Istanbul shape).
 */

import { Schema } from '@shared/schema'
import { objectEntries, objectMap, unknownField } from '../support/object-fields'

/** Two coverers are enough: a unit is either unique to one file or shared. */
const MAX_COVERERS = 2
export const COVERAGE_INDEX_VERSION = 1

export interface CoverageIndex {
  readonly version: typeof COVERAGE_INDEX_VERSION
  readonly commit: string
  readonly generatedAt: string
  /** The test files measured, by position; `units` refers to them by index. */
  readonly files: readonly string[]
  /** Test files whose run failed: their units are missing, so treat the index as partial. */
  readonly failed: readonly string[]
  /** Unit to the first one or two files (by position in `files`) that cover it. */
  readonly units: Readonly<Record<string, readonly number[]>>
  readonly durationMs: number
}

/** Source files whose coverage counts: product and tooling code, not tests or test support. */
const SOURCE = /^(?:src|scripts|functions|website\/src|e2e\/support|packages\/[^/]+\/src)\//u
const TEST_CODE = /\.test\.tsx?$|__tests__|test-support|test-utils/u

interface Location {
  readonly line: number
  readonly column: number
}

/** One file of `coverage-final.json`: location maps and hit counts, both keyed by unit id. */
const fileCoverageSchema = Schema.Struct({
  statementMap: unknownField,
  s: unknownField,
  branchMap: unknownField,
  b: unknownField,
})
const locationSchema = Schema.Struct({
  start: Schema.Struct({ line: Schema.Number, column: Schema.Number }),
})
const branchSchema = Schema.Struct({ loc: unknownField })
const coverageIndexFieldsSchema = Schema.Struct({
  version: Schema.Literal(COVERAGE_INDEX_VERSION),
  files: Schema.Array(Schema.Unknown),
  failed: Schema.Array(Schema.Unknown),
  units: Schema.ObjectKeyword,
})

function location(value: unknown) {
  if (!Schema.is(locationSchema)(value)) return undefined
  const { line, column } = value.start
  const result: Location | undefined = { line, column }
  return result
}

/** The units one file's `coverage-final.json` reached, with paths relative to `root`. */
export function coveredUnits(coverage: unknown, root: string) {
  const units: string[] = []
  const prefix = root.endsWith('/') ? root : `${root}/`
  for (const [absolute, raw] of objectEntries(coverage) ?? []) {
    const file = absolute.startsWith(prefix) ? absolute.slice(prefix.length) : absolute
    if (!SOURCE.test(file) || TEST_CODE.test(file)) continue
    const entry = Schema.is(fileCoverageSchema)(raw) ? raw : {}
    units.push(...statementUnits(file, entry), ...branchUnits(file, entry))
  }
  return units
}

type FileCoverage = Schema.Schema.Type<typeof fileCoverageSchema>

/** The statements of one file that ran: `s` counts hits, `statementMap` locates each by id. */
function statementUnits(file: string, entry: FileCoverage) {
  const units: string[] = []
  const statementMap = objectMap(entry.statementMap)
  for (const [id, hits] of objectEntries(entry.s) ?? []) {
    const start = location(statementMap?.get(id))
    if (typeof hits === 'number' && hits > 0 && start) {
      units.push(`${file}:${start.line}:${start.column}`)
    }
  }
  return units
}

/** The branch arms of one file that ran: `b` counts hits per arm, `branchMap` locates each. */
function branchUnits(file: string, entry: FileCoverage) {
  const units: string[] = []
  const branchMap = objectMap(entry.branchMap)
  for (const [id, arms] of objectEntries(entry.b) ?? []) {
    const branch = branchMap?.get(id)
    const start = location(Schema.is(branchSchema)(branch) ? branch.loc : undefined)
    if (!Array.isArray(arms) || !start) continue
    arms.forEach((hits: unknown, arm) => {
      if (typeof hits === 'number' && hits > 0) {
        units.push(`${file}:${start.line}:${start.column}#${arm}`)
      }
    })
  }
  return units
}

/** Folds measured files into an index; a file measured twice keeps its last units. */
export class CoverageIndexBuilder {
  private readonly files: string[] = []
  private readonly positions = new Map<string, number>()
  private readonly failed = new Set<string>()
  private readonly units = new Map<string, number[]>()

  add(file: string, units: readonly string[] | undefined) {
    if (units === undefined) {
      this.failed.add(file)
      return
    }
    const position = this.position(file)
    for (const unit of units) this.cover(unit, position)
  }

  /** Adds every file and unit of another index (a shard of the same commit). */
  merge(index: CoverageIndex) {
    for (const file of index.failed) this.failed.add(file)
    const positions = index.files.map((file) => this.position(file))
    for (const [unit, coverers] of Object.entries(index.units)) {
      for (const position of coverers) {
        const mapped = positions[position]
        if (mapped !== undefined) this.cover(unit, mapped)
      }
    }
  }

  build(commit: string, durationMs: number) {
    const index: CoverageIndex = {
      version: COVERAGE_INDEX_VERSION,
      commit,
      generatedAt: new Date().toISOString(),
      files: [...this.files],
      failed: [...this.failed].toSorted(),
      units: Object.fromEntries(this.units),
      durationMs,
    }
    return index
  }

  private cover(unit: string, position: number) {
    const coverers = this.units.get(unit)
    if (coverers === undefined) {
      this.units.set(unit, [position])
      return
    }
    if (coverers.length < MAX_COVERERS && !coverers.includes(position)) coverers.push(position)
  }

  private position(file: string) {
    const known = this.positions.get(file)
    if (known !== undefined) return known
    this.files.push(file)
    this.positions.set(file, this.files.length - 1)
    return this.files.length - 1
  }
}

/** The units `file` covers that the index has no other test file covering. */
export function uniqueUnits(index: CoverageIndex, file: string, units: readonly string[]) {
  const self = index.files.indexOf(file)
  return [...new Set(units)].filter((unit) => {
    const coverers = index.units[unit] ?? []
    return coverers.every((position) => position === self)
  })
}

export function isCoverageIndex(value: unknown): value is CoverageIndex {
  return Schema.is(coverageIndexFieldsSchema)(value)
}
