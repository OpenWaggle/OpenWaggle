import { Option, SchemaGetter } from 'effect'
import { Schema } from '@shared/schema'

/**
 * Tolerant-reader fields whose decoded type matches a strict schema's exactly, under
 * `exactOptionalPropertyTypes`: a field that is missing or does not decode is left out (or takes
 * its fallback) instead of becoming `undefined`. Like `./lenient`, use these only where the old
 * reader skipped a malformed field on purpose.
 */

/** An exact optional property: its value when it decodes, otherwise no property at all. */
export function lenientExactOptional<A, I>(schema: Schema.Codec<A, I>) {
  const decode = Schema.decodeUnknownOption(schema)
  return Schema.optionalKey(Schema.Unknown).pipe(
    Schema.decodeTo(Schema.optionalKey(Schema.toType(schema)), {
      decode: SchemaGetter.transformOptional((value) => Option.flatMap(value, decode)),
      encode: SchemaGetter.transformOptional((value) => value),
    }),
  )
}

/** A required property: its value when it decodes, otherwise `fallback`. */
export function lenientWithFallback<A, I>(schema: Schema.Codec<A, I>, fallback: () => NoInfer<A>) {
  const decode = Schema.decodeUnknownOption(schema)
  return Schema.optionalKey(Schema.Unknown).pipe(
    Schema.decodeTo(Schema.toType(schema), {
      decode: SchemaGetter.transformOptional((value) =>
        Option.some(Option.getOrElse(Option.flatMap(value, decode), fallback)),
      ),
      encode: SchemaGetter.transformOptional((value) => value),
    }),
  )
}

/**
 * A required property that a sanitizer resolves from whatever is stored: `resolve` receives the
 * raw value (`undefined` when missing) and returns the value to keep, clamped, normalized or
 * defaulted as that setting tolerates.
 */
export function lenientResolved<A, I>(schema: Schema.Codec<A, I>, resolve: (raw: unknown) => A) {
  return Schema.optionalKey(Schema.Unknown).pipe(
    Schema.decodeTo(Schema.toType(schema), {
      decode: SchemaGetter.transformOptional((value) =>
        Option.some(resolve(Option.getOrUndefined(value))),
      ),
      encode: SchemaGetter.transformOptional((value) => value),
    }),
  )
}
