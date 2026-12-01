/**
 * The checks OpenWaggle's schemas use, with the expectations Effect 3's refinements of the same
 * names wrote: their `title` names the check in a printed schema, their `description` is what an
 * issue says was expected (`Expected a string at most 3 character(s) long, actual "abcd"`), and
 * their JSON Schema is the keyword Effect 3 published. Effect 4's own checks word both
 * differently, and some publish differently (`isInt` adds safe-integer bounds, `isPattern` drops a
 * pattern without the `u` flag), so a schema built from these keeps the messages users and models
 * see and the JSON Schemas tools advertise.
 */
import * as Schema from 'effect/Schema'

type FilterAnnotations = Schema.Annotations.Filter

/** A string of at most `maxLength` UTF-16 code units. */
export function maxLength(maxLength: number, annotations?: FilterAnnotations) {
  return Schema.isMaxLength(maxLength, {
    title: `maxLength(${String(maxLength)})`,
    description: `a string at most ${String(maxLength)} character(s) long`,
    toJsonSchema: () => ({ maxLength }),
    ...annotations,
  })
}

/** A string of at least `minLength` UTF-16 code units. */
export function minLength(minLength: number, annotations?: FilterAnnotations) {
  return Schema.isMinLength(minLength, {
    title: `minLength(${String(minLength)})`,
    description: `a string at least ${String(minLength)} character(s) long`,
    toJsonSchema: () => ({ minLength }),
    ...annotations,
  })
}

/** A string of exactly `length` UTF-16 code units. */
export function length(length: number, annotations?: FilterAnnotations) {
  return Schema.isBetweenLength(length, length, {
    title: `length(${String(length)})`,
    description:
      length === 1 ? 'a single character' : `a string ${String(length)} character(s) long`,
    toJsonSchema: () => ({ minLength: length, maxLength: length }),
    ...annotations,
  })
}

/** An array of at most `maxItems` items. */
export function maxItems(maxItems: number, annotations?: FilterAnnotations) {
  return Schema.isMaxLength(maxItems, {
    title: `maxItems(${String(maxItems)})`,
    description: `an array of at most ${String(maxItems)} item(s)`,
    toJsonSchema: () => ({ maxItems }),
    ...annotations,
  })
}

/** An array of at least `minItems` items. */
export function minItems(minItems: number, annotations?: FilterAnnotations) {
  return Schema.isMinLength(minItems, {
    title: `minItems(${String(minItems)})`,
    description: `an array of at least ${String(minItems)} item(s)`,
    toJsonSchema: () => ({ minItems }),
    ...annotations,
  })
}

/** A safe integer. */
export function int(annotations?: FilterAnnotations) {
  return Schema.isInt({
    title: 'int',
    description: 'an integer',
    toJsonSchema: () => ({ type: 'integer' }),
    ...annotations,
  })
}

/** A number that is neither `NaN` nor infinite. */
export function finite(annotations?: FilterAnnotations) {
  return Schema.isFinite({
    title: 'finite',
    description: 'a finite number',
    toJsonSchema: () => ({}),
    ...annotations,
  })
}

/** A number greater than `exclusiveMinimum`. */
export function greaterThan(exclusiveMinimum: number, annotations?: FilterAnnotations) {
  return Schema.isGreaterThan(exclusiveMinimum, {
    title: `greaterThan(${String(exclusiveMinimum)})`,
    description:
      exclusiveMinimum === 0
        ? 'a positive number'
        : `a number greater than ${String(exclusiveMinimum)}`,
    toJsonSchema: () => ({ exclusiveMinimum }),
    ...annotations,
  })
}

/** A number of at least `minimum`. */
export function greaterThanOrEqualTo(minimum: number, annotations?: FilterAnnotations) {
  return Schema.isGreaterThanOrEqualTo(minimum, {
    title: `greaterThanOrEqualTo(${String(minimum)})`,
    description:
      minimum === 0
        ? 'a non-negative number'
        : `a number greater than or equal to ${String(minimum)}`,
    toJsonSchema: () => ({ minimum }),
    ...annotations,
  })
}

/** A number less than `exclusiveMaximum`. */
export function lessThan(exclusiveMaximum: number, annotations?: FilterAnnotations) {
  return Schema.isLessThan(exclusiveMaximum, {
    title: `lessThan(${String(exclusiveMaximum)})`,
    description:
      exclusiveMaximum === 0
        ? 'a negative number'
        : `a number less than ${String(exclusiveMaximum)}`,
    toJsonSchema: () => ({ exclusiveMaximum }),
    ...annotations,
  })
}

/** A number of at most `maximum`. */
export function lessThanOrEqualTo(maximum: number, annotations?: FilterAnnotations) {
  return Schema.isLessThanOrEqualTo(maximum, {
    title: `lessThanOrEqualTo(${String(maximum)})`,
    description:
      maximum === 0 ? 'a non-positive number' : `a number less than or equal to ${String(maximum)}`,
    toJsonSchema: () => ({ maximum }),
    ...annotations,
  })
}

/** A number from `minimum` to `maximum`, both included. */
export function between(minimum: number, maximum: number, annotations?: FilterAnnotations) {
  return Schema.isBetween(
    { minimum, maximum },
    {
      title: `between(${String(minimum)}, ${String(maximum)})`,
      description: `a number between ${String(minimum)} and ${String(maximum)}`,
      toJsonSchema: () => ({ minimum, maximum }),
      ...annotations,
    },
  )
}

/** A number of at least zero. */
export function nonNegative(annotations?: FilterAnnotations) {
  return greaterThanOrEqualTo(0, { title: 'nonNegative', ...annotations })
}

/** A number greater than zero. */
export function positive(annotations?: FilterAnnotations) {
  return greaterThan(0, { title: 'positive', ...annotations })
}

/** A string `regExp` matches; JSON Schema gets its source, without flags. */
export function pattern(regExp: RegExp, annotations?: FilterAnnotations) {
  const source = regExp.source
  return Schema.isPattern(regExp, {
    description: `a string matching the pattern ${source}`,
    toJsonSchema: () => ({ pattern: source }),
    ...annotations,
  })
}

/** A string with no leading or trailing whitespace. */
export function trimmed(annotations?: FilterAnnotations) {
  return Schema.isTrimmed({
    title: 'trimmed',
    description: 'a string with no leading or trailing whitespace',
    toJsonSchema: () => ({ pattern: '^\\S[\\s\\S]*\\S$|^\\S$|^$' }),
    ...annotations,
  })
}
