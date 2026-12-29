import type { Static, TSchema } from 'typebox'
import { Check, Errors } from 'typebox/value'
import type { PullRequestToolAnswer } from './pull-request-tool-context'
import { failed } from './pull-request-tool-result'

/**
 * Optional arguments some providers send as `null` mean "not given", at any depth: an object's
 * `null` properties are dropped, inside arrays too. An array keeps every element, so a `null` in a
 * list still fails the schema.
 */
export function withoutNulls(params: unknown): unknown {
  if (Array.isArray(params)) return params.map(withoutNulls)
  if (typeof params !== 'object' || params === null) return params
  return Object.fromEntries(
    Object.entries(params).flatMap(([key, value]) =>
      value === null ? [] : [[key, withoutNulls(value)]],
    ),
  )
}

function invalidArguments(name: string, schema: TSchema, params: unknown) {
  const details = [...Errors(schema, params)]
    .map((error) => `${error.instancePath || 'arguments'}: ${error.message}`)
    .join('; ')
  return failed('invalid-target', `Invalid ${name} arguments: ${details}`)
}

export function validateToolArgs(name: string, schema: TSchema, params: unknown) {
  return Check(schema, params) ? null : invalidArguments(name, schema, params)
}

/** Runs a handler with the arguments once they pass its tool's schema. */
export function checkedToolArgs<S extends TSchema>(
  name: string,
  schema: S,
  params: unknown,
  handler: (params: Static<S>) => Promise<PullRequestToolAnswer>,
) {
  if (!Check(schema, params)) return Promise.resolve(invalidArguments(name, schema, params))
  return handler(params)
}
