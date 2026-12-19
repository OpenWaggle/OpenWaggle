import { isMatching, P } from '@diegogbrisa/ts-match'
import type { TSchema } from 'typebox'
import { Check, Errors } from 'typebox/value'
import { SESSION_TITLE_NON_BLANK_PATTERN } from '@shared/session-title'
import {
  isJsonSchemaObject,
  type JsonSchemaObject,
  keywordsOf,
  propertiesOf,
  requiredOf,
} from './json-schema-object'

/** The longest argument value quoted back in an error, in characters. */
const QUOTED_VALUE_LIMIT = 80

/**
 * The strings a schema accepts when it is a string `const`, a union of string `const`s or a
 * string `enum`; empty for any other schema. Errors and the flat schema's per-action notes read
 * accepted values from the action's own variant through this, never from a hand-kept list.
 */
export function literalChoices(schema: unknown) {
  if (isMatching({ const: P.string }, schema)) return [schema.const]
  if (isMatching({ anyOf: P.array({ const: P.string }) }, schema)) {
    return schema.anyOf.map((member) => member.const)
  }
  if (isMatching({ enum: P.array(P.string) }, schema)) return [...schema.enum]
  const none: string[] = []
  return none
}

function numericKeyword(schema: object, key: string) {
  const value: unknown = Reflect.get(schema, key)
  return typeof value === 'number' ? value : undefined
}

function describeNumber(type: string, schema: object) {
  const minimum = numericKeyword(schema, 'minimum')
  const maximum = numericKeyword(schema, 'maximum')
  if (minimum !== undefined && maximum !== undefined) return `${type} ${minimum}..${maximum}`
  if (minimum !== undefined) return `${type} >= ${minimum}`
  if (maximum !== undefined) return `${type} <= ${maximum}`
  return type
}

function describeString(schema: object) {
  const pattern: unknown = Reflect.get(schema, 'pattern')
  const maxLength = numericKeyword(schema, 'maxLength')
  const base =
    pattern === SESSION_TITLE_NON_BLANK_PATTERN
      ? 'non-blank string'
      : (numericKeyword(schema, 'minLength') ?? 0) > 0
        ? 'non-empty string'
        : 'string'
  const limits = [
    ...(maxLength === undefined ? [] : [`of at most ${maxLength} characters`]),
    ...(typeof pattern === 'string' && pattern !== SESSION_TITLE_NON_BLANK_PATTERN
      ? [`matching /${pattern}/`]
      : []),
  ]
  return [base, ...limits].join(' ')
}

function describeItemCount(schema: object) {
  const minItems = numericKeyword(schema, 'minItems')
  const maxItems = numericKeyword(schema, 'maxItems')
  if (minItems !== undefined && maxItems !== undefined) return `${minItems}..${maxItems} items`
  if (minItems !== undefined) return `at least ${minItems} items`
  if (maxItems !== undefined) return `at most ${maxItems} items`
  return undefined
}

function describeArray(schema: object, items: unknown, expandObjects: boolean) {
  const count = describeItemCount(schema)
  const limits = [
    ...(count === undefined ? [] : [count]),
    ...(Reflect.get(schema, 'uniqueItems') === true ? ['unique'] : []),
  ]
  const of = `array of ${describeExpected(items, expandObjects)}`
  return limits.length === 0 ? of : `${of} (${limits.join(', ')})`
}

/** The numbers of a union of number `const`s, such as weekdays; empty for any other schema. */
function numberChoices(anyOf: readonly unknown[]) {
  const numbers = anyOf.flatMap((member) =>
    isMatching({ const: P.number }, member) ? [member.const] : [],
  )
  return numbers.length === anyOf.length ? numbers : []
}

function describeObject(schema: JsonSchemaObject, expand: boolean) {
  const properties = Object.entries(propertiesOf(schema))
  if (!expand || properties.length === 0) return 'object'
  const required = new Set(requiredOf(schema))
  const fields = properties.map(
    ([key, property]) =>
      `${key}${required.has(key) ? '' : '?'}: ${describeExpected(property, false)}`,
  )
  return `{ ${fields.join(', ')} }`
}

/**
 * A short reading of what a schema accepts, such as `non-blank string of at most 120 characters`,
 * `a|b|c`, `array of string (1..8 items)` or `array of { kind: a|b, summary: string }`. Only
 * the outermost object is spelled out, so a deep shape stays one line; `help` has the full schema.
 */
export function describeExpected(schema: unknown, expandObjects = true): string {
  if (!isJsonSchemaObject(schema)) return 'any value'
  const choices = literalChoices(schema)
  if (choices.length > 0) return choices.join('|')
  const { type, anyOf, items, const: constant } = keywordsOf(schema)
  if (constant !== undefined) return JSON.stringify(constant)
  if (Array.isArray(anyOf)) {
    const numbers = numberChoices(anyOf)
    if (numbers.length > 0) return numbers.join('|')
    const members = new Set(anyOf.map((member) => describeExpected(member, expandObjects)))
    return [...members].join(' or ')
  }
  if (type === 'string') return describeString(schema)
  if (type === 'integer' || type === 'number') return describeNumber(type, schema)
  if (type === 'array') return describeArray(schema, items, expandObjects)
  if (type === 'object') return describeObject(schema, expandObjects)
  if (typeof type === 'string') return type
  return 'any value'
}

function quoted(value: unknown) {
  const text = JSON.stringify(value) ?? String(value)
  return text.length > QUOTED_VALUE_LIMIT ? `${text.slice(0, QUOTED_VALUE_LIMIT - 1)}…` : text
}

function propertyProblem(action: string, key: string, schema: TSchema, value: unknown) {
  const choices = literalChoices(schema)
  const expected =
    choices.length > 0
      ? `Use one of: ${choices.join(', ')}.`
      : `Expected: ${describeExpected(schema)}.`
  return `${key}: ${quoted(value)} is not accepted by ${action}. ${expected}`
}

/** One line per property the action's variant refuses or misses, in the variant's order. */
function propertyProblems(action: string, variant: JsonSchemaObject, params: object) {
  const required = new Set(requiredOf(variant))
  return Object.entries(propertiesOf(variant)).flatMap(([key, schema]) => {
    if (key === 'action' || !isJsonSchemaObject(schema)) return []
    const value: unknown = Object.hasOwn(params, key) ? Reflect.get(params, key) : undefined
    if (value === undefined) {
      return required.has(key)
        ? [`${key}: required by ${action}. Expected: ${describeExpected(schema)}.`]
        : []
    }
    // A JSON Schema object from a TypeBox variant: Check reads it as the schema it is.
    const property: TSchema = schema
    return Check(property, value) ? [] : [propertyProblem(action, key, property, value)]
  })
}

/**
 * The validator's own errors, without the per-member noise of a failed union, for a failure no
 * single property explains. A property refused by a `false` schema is named as refused.
 */
function validatorProblems(action: string, variant: TSchema, params: unknown) {
  const lines = [...Errors(variant, params)]
    .filter((error) => error.keyword !== 'anyOf' && error.keyword !== 'const')
    .map((error) => {
      const path = error.instancePath.slice(1).replaceAll('/', '.') || 'arguments'
      const message =
        error.message === 'schema is false' ? `not accepted by ${action}` : error.message
      return `${path}: ${message}.`
    })
  return [...new Set(lines)]
}

/**
 * The error a model reads for a hive call its action's variant refuses: one line per bad field,
 * naming the action and what it accepts, then where to find the full contract. The flat provider
 * schema merges every action's values (a root anyOf breaks some providers), so it offers values a
 * given action refuses, such as spawn's `workspace: "current"` (#582).
 */
export function invalidHiveArgumentsMessage(action: string, variant: TSchema, params: unknown) {
  const problems =
    isJsonSchemaObject(variant) && typeof params === 'object' && params !== null
      ? propertyProblems(action, variant, params)
      : []
  const lines = problems.length > 0 ? problems : validatorProblems(action, variant, params)
  const help = `Call help with topic "${action}" for every parameter.`
  return lines.length === 0
    ? `The arguments do not match hive action "${action}". ${help}`
    : `${lines.join('\n')} ${help}`
}
