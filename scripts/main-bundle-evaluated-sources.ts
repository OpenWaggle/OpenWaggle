/**
 * Which source modules a run of a built main bundle evaluated, from V8's coverage of the run
 * (`NODE_V8_COVERAGE`) and the bundle's hidden source map. Rolldown wraps each module's top level
 * in an `__esmMin` initializer that runs when the module is first imported, so a module whose code
 * ran is one whose mapped code sits in a function V8 counted as called. Only the bundle's own
 * coverage counts; the probe that loads it is a separate script.
 */
import { readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { Schema } from '@shared/schema'

const BASE64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'
const VLQ_CONTINUATION = 32
const VLQ_DIGIT = 31
const VLQ_SHIFT = 5
/** A segment with a source has at least its column, source, line and column fields. */
const SOURCE_SEGMENT_FIELDS = 4

const sourceMapSchema = Schema.Struct({
  sources: Schema.Array(Schema.String),
  mappings: Schema.String,
})

const coverageRangeSchema = Schema.Struct({
  startOffset: Schema.Number,
  endOffset: Schema.Number,
  count: Schema.Number,
})

const coverageSchema = Schema.Struct({
  result: Schema.Array(
    Schema.Struct({
      url: Schema.String,
      functions: Schema.Array(Schema.Struct({ ranges: Schema.Array(coverageRangeSchema) })),
    }),
  ),
})

type CoverageRange = typeof coverageRangeSchema.Type

/** Each mapped segment of a source map: its line and column in the bundle, and its source index. */
export function sourceMapSegments(mappings: string) {
  const segments: { line: number; column: number; source: number }[] = []
  const fields: number[] = []
  let line = 0
  let column = 0
  let source = 0
  const endSegment = () => {
    if (fields.length === 0) return
    column += fields[0] ?? 0
    if (fields.length >= SOURCE_SEGMENT_FIELDS) {
      source += fields[1] ?? 0
      segments.push({ line, column, source })
    }
    fields.length = 0
  }
  let index = 0
  while (index < mappings.length) {
    const character = mappings[index]
    if (character === ',' || character === ';') {
      endSegment()
      index += 1
      if (character === ';') {
        line += 1
        column = 0
      }
      continue
    }
    let value = 0
    let shift = 0
    let digit = VLQ_CONTINUATION
    while (digit & VLQ_CONTINUATION) {
      digit = BASE64.indexOf(mappings[index] ?? '')
      if (digit < 0) throw new Error(`The source map has a bad character at ${String(index)}.`)
      value |= (digit & VLQ_DIGIT) << shift
      shift += VLQ_SHIFT
      index += 1
    }
    // The lowest bit is the sign.
    fields.push(value & 1 ? -(value >>> 1) : value >>> 1)
  }
  endSegment()
  return segments
}

/**
 * The count of the innermost range holding each offset, for offsets in ascending order. V8 nests
 * a block's range inside its function's, and a function's inside the one that declares it.
 */
function innermostCounts(ranges: readonly CoverageRange[]) {
  const sorted = ranges.toSorted(
    (a, b) => a.startOffset - b.startOffset || b.endOffset - a.endOffset,
  )
  const open: CoverageRange[] = []
  let next = 0
  return (offset: number) => {
    while ((sorted[next]?.startOffset ?? Number.POSITIVE_INFINITY) <= offset) {
      const range = sorted[next]
      next += 1
      if (range === undefined) break
      while ((open.at(-1)?.endOffset ?? Number.POSITIVE_INFINITY) <= range.startOffset) open.pop()
      open.push(range)
    }
    while ((open.at(-1)?.endOffset ?? Number.POSITIVE_INFINITY) <= offset) open.pop()
    return open.at(-1)?.count ?? 0
  }
}

/** A source map's source as a repository path: `../../src/main/index.ts` is `src/main/index.ts`. */
function repositoryPath(source: string) {
  return source.replaceAll('\\', '/').replace(/^(?:\.\.\/)+/u, '')
}

/**
 * The sources whose mapped code sits in a range V8 counted as run, given the bundle's text, its
 * source map and the coverage functions V8 reported for it.
 */
export function executedSources(input: {
  readonly code: string
  readonly map: { readonly sources: readonly string[]; readonly mappings: string }
  readonly functions: readonly { readonly ranges: readonly CoverageRange[] }[]
}) {
  const lineStarts = [0]
  for (let offset = input.code.indexOf('\n'); offset !== -1;) {
    lineStarts.push(offset + 1)
    offset = input.code.indexOf('\n', offset + 1)
  }
  const countAt = innermostCounts(input.functions.flatMap((entry) => entry.ranges))
  const executed = new Set<string>()
  // Segments come in bundle order, so the offsets ascend as innermostCounts needs.
  for (const segment of sourceMapSegments(input.map.mappings)) {
    const source = input.map.sources[segment.source]
    const offset = (lineStarts[segment.line] ?? Number.POSITIVE_INFINITY) + segment.column
    if (source !== undefined && countAt(offset) > 0) executed.add(source)
  }
  return [...executed].map(repositoryPath).toSorted()
}

/** What `bundlePath` evaluated in a run whose coverage V8 wrote to `coverageDirectory`. */
export function bundleEvaluatedSources(bundlePath: string, coverageDirectory: string) {
  const url = pathToFileURL(path.resolve(bundlePath)).href
  const functions = readdirSync(coverageDirectory).flatMap((file) => {
    const coverage = Schema.decodeUnknownSync(coverageSchema)(
      JSON.parse(readFileSync(path.join(coverageDirectory, file), 'utf8')),
    )
    return coverage.result
      .filter((script) => script.url === url)
      .flatMap((script) => script.functions)
  })
  if (functions.length === 0) throw new Error(`V8 reported no coverage of ${bundlePath}.`)
  return executedSources({
    code: readFileSync(bundlePath, 'utf8'),
    map: Schema.decodeUnknownSync(sourceMapSchema)(
      JSON.parse(readFileSync(`${bundlePath}.map`, 'utf8')),
    ),
    functions,
  })
}
