// Relative paths, not the `@openwaggle/extension-sdk/internal/*` alias the rest of the host uses:
// electron-builder.ts reaches this file through jiti, which resolves as Node does and ignores
// tsconfig paths (scripts/__tests__/electron-builder-config-imports.unit.test.ts).
import * as SchemaCheck from '../../packages/extension-sdk/src/internal/schema-checks'
import * as SchemaParse from '../../packages/extension-sdk/src/internal/schema-decode'
import { ParseError } from '../../packages/extension-sdk/src/internal/schema-decode'
import { unknownField } from '../../packages/extension-sdk/src/internal/schema-fields'
import {
  formatIssues,
  type FormattedIssue,
} from '../../packages/extension-sdk/src/internal/schema-issues'
import * as Result from 'effect/Result'
import * as Schema from 'effect/Schema'
import type * as SchemaAST from 'effect/SchemaAST'
import type * as SchemaIssue from 'effect/SchemaIssue'

/**
 * `SchemaParse` holds `Schema.decodeUnknownSync`, `decodeUnknownResult` and `decodeUnknownEffect`
 * as Effect 3's decoders behaved: a refused value fails with a `ParseError` whose message is the
 * issue tree Effect 3 printed, naming the refused value. Use them instead of `Schema`'s own.
 */
export { ParseError, Schema, SchemaCheck, SchemaParse, unknownField }

export type SchemaType<TSchema extends Schema.Top> = TSchema['Type']

/** A schema that decodes without services. */
export type DecodingSchema<A> = Schema.ConstraintDecoder<A>

export interface SafeDecodeSuccess<A> {
  readonly success: true
  readonly data: A
}

export interface SafeDecodeFailure {
  readonly success: false
  readonly issues: readonly string[]
}

function formatIssuePath(path: readonly PropertyKey[]) {
  const joinedPath = path.map(String).join('.')
  return joinedPath.length > 0 ? joinedPath : '(root)'
}

function issueOf(error: unknown) {
  if (error instanceof ParseError) return error.issue
  if (Schema.isSchemaError(error)) return error.issue
  return null
}

function formatted(issue: SchemaIssue.Issue) {
  return formatIssues(issue).map(
    (entry: FormattedIssue) => `${formatIssuePath(entry.path)}: ${entry.message}`,
  )
}

/** Every issue of a refused value, `path: message`. */
export function formatParseError(error: ParseError | Schema.SchemaError) {
  return formatted(error.issue)
}

export function getParseIssues(error: unknown) {
  const issue = issueOf(error)
  return issue === null ? null : formatted(issue)
}

/**
 * Where a decode failed and how (`path: Missing`, `path: Unexpected`, ...), without the issue
 * messages: those embed the value that failed, which can be transcript or tool content.
 */
export function getParseIssuePaths(error: unknown) {
  const issue = issueOf(error)
  if (issue === null) return null
  return formatIssues(issue).map((entry) => `${formatIssuePath(entry.path)}: ${entry._tag}`)
}

/**
 * Decodes `value`, or fails with a `ParseError`. `options` are Effect's parse options, such as
 * `onExcessProperty` or `errors`.
 */
export function decodeUnknownResult<A>(
  schema: DecodingSchema<A>,
  value: unknown,
  options: SchemaAST.ParseOptions = {},
) {
  return SchemaParse.decodeUnknownResult(schema, options)(value)
}

export function decodeUnknownOrThrow<A>(schema: DecodingSchema<A>, value: unknown) {
  return Result.getOrThrow(decodeUnknownResult(schema, value))
}

/** Decode an external boundary while rejecting undeclared object properties. */
export function decodeUnknownExactOrThrow<A>(schema: DecodingSchema<A>, value: unknown) {
  return Result.getOrThrow(decodeUnknownResult(schema, value, { onExcessProperty: 'error' }))
}

export function parseJsonUnknown(raw: string) {
  const parsed: unknown = JSON.parse(raw)
  return parsed
}

export function safeDecodeUnknown<A>(schema: DecodingSchema<A>, value: unknown) {
  const decoded = decodeUnknownResult(schema, value)
  if (Result.isSuccess(decoded)) {
    return { success: true, data: decoded.success } satisfies
      | SafeDecodeSuccess<A>
      | SafeDecodeFailure
  }
  return { success: false, issues: formatted(decoded.failure.issue) } satisfies
    | SafeDecodeSuccess<A>
    | SafeDecodeFailure
}
