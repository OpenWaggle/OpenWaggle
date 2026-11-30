import * as Cause from 'effect/Cause'
import * as Data from 'effect/Data'
import * as Effect from 'effect/Effect'
import * as Exit from 'effect/Exit'
import * as Option from 'effect/Option'
import * as Result from 'effect/Result'
import * as Schema from 'effect/Schema'
import type * as SchemaAST from 'effect/SchemaAST'
import type * as SchemaIssue from 'effect/SchemaIssue'
import { formatIssueTree } from './schema-issues.js'

/**
 * A value a schema refused. Its message is the issue tree Effect 3's `ParseError` printed, which
 * logs, error reports and some user-facing errors carry.
 */
export class ParseError extends Data.TaggedError('ParseError')<{
  readonly issue: SchemaIssue.Issue
}> {
  override get message() {
    return formatIssueTree(this.issue)
  }

  override toString() {
    return this.message
  }
}

/** Issues keep the refused value, which Effect 3's messages named (`actual 7`). */
const REPORT_INPUT = { reportInput: true } as const satisfies SchemaAST.ParseOptions

function withReportedInput(options: SchemaAST.ParseOptions | undefined) {
  return { ...options, ...REPORT_INPUT }
}

/**
 * `Schema.decodeUnknownResult` as Effect 3's decoders behaved: the failure is a `ParseError`
 * whose issues name the refused value, and an error thrown while reading the value, such as by a
 * throwing getter or Proxy, is rethrown as it was. Effect 4's Result decoder replaces it.
 */
export function decodeUnknownResult<S extends Schema.ConstraintDecoder<unknown>>(
  schema: S,
  options?: SchemaAST.ParseOptions,
) {
  const decode = Schema.decodeUnknownExit(schema, withReportedInput(options))
  return (input: unknown, overrides?: SchemaAST.ParseOptions) => {
    const exit = decode(input, overrides === undefined ? undefined : withReportedInput(overrides))
    if (Exit.isSuccess(exit)) return Result.succeed(exit.value)
    const failure = Cause.findErrorOption(exit.cause)
    if (Option.isSome(failure)) return Result.fail(new ParseError({ issue: failure.value.issue }))
    throw Cause.squash(exit.cause)
  }
}

/** `Schema.decodeUnknownSync` as Effect 3's: it throws a `ParseError` for a refused value. */
export function decodeUnknownSync<S extends Schema.ConstraintDecoder<unknown>>(
  schema: S,
  options?: SchemaAST.ParseOptions,
) {
  const decode = decodeUnknownResult(schema, options)
  return (input: unknown, overrides?: SchemaAST.ParseOptions) =>
    Result.getOrThrow(decode(input, overrides))
}

/** `Schema.decodeUnknownEffect` as Effect 3's `decodeUnknown`: it fails with a `ParseError`. */
export function decodeUnknownEffect<S extends Schema.ConstraintDecoder<unknown>>(
  schema: S,
  options?: SchemaAST.ParseOptions,
) {
  const decode = decodeUnknownResult(schema, options)
  return (input: unknown, overrides?: SchemaAST.ParseOptions) =>
    Effect.suspend(() => Effect.fromResult(decode(input, overrides)))
}
