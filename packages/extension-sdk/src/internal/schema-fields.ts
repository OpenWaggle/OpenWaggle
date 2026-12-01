import { decodeUnknownResult } from './schema-decode.js'
import * as Effect from 'effect/Effect'
import * as Result from 'effect/Result'
import * as Schema from 'effect/Schema'

/**
 * A required struct field holding any value, whose missing key reads as `undefined`.
 *
 * Effect 3 decoded a missing required key by passing `undefined` to the field's schema, so an
 * `unknown` field accepted a message that left the key out, as `JSON.stringify` does for an
 * `undefined` value. Effect 4 refuses a missing required key; this field keeps the old reading.
 */
export const unknownField = Schema.Unknown.pipe(
  Schema.withDecodingDefault(Effect.succeed(undefined)),
)

/**
 * The annotation that marks the guard `withExcessPropertiesRefused` adds; its value is the
 * guarded schema's AST, which JSON Schema describes in place of the guard.
 */
export const EXCESS_PROPERTIES_REFUSED_ANNOTATION = 'openwaggle/excessPropertiesRefused'

/**
 * `schema`, refusing any key it does not declare, at every depth, as Effect 3's
 * `parseOptions: { onExcessProperty: 'error' }` annotation did. Effect 4 has no per-schema parse
 * options, so a guard decodes the value with that option first; the issues it reports are the
 * ones the annotated schema reported.
 */
export function withExcessPropertiesRefused<
  S extends Schema.Top & Schema.ConstraintDecoder<unknown>,
>(schema: S) {
  return Schema.Unknown.pipe(
    Schema.check(
      Schema.makeFilter(
        (input, _ast, options) => {
          const decoded = decodeUnknownResult(schema, {
            ...options,
            onExcessProperty: 'error',
          })(input)
          return Result.isSuccess(decoded) || decoded.failure.issue
        },
        { [EXCESS_PROPERTIES_REFUSED_ANNOTATION]: schema.ast },
      ),
    ),
    Schema.decodeTo(schema),
  )
}
