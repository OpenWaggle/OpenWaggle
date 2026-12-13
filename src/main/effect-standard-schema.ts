import type { StandardSchemaWithJSON } from '@modelcontextprotocol/server'
import { formatIssues } from '@openwaggle/extension-sdk/internal/schema-issues'
import { makeJsonSchema } from '@shared/effect-json-schema'
import * as Result from 'effect/Result'
import * as Schema from 'effect/Schema'
import type { ParseOptions } from 'effect/SchemaAST'

/**
 * How an MCP tool or prompt schema decodes a call: every issue is reported, each with its field
 * path, and a key the schema does not declare is refused, as `additionalProperties: false` in the
 * advertised JSON Schema says.
 */
export const MCP_SCHEMA_PARSE_OPTIONS = {
  errors: 'all',
  onExcessProperty: 'error',
} as const satisfies ParseOptions

const JSON_SCHEMA_TARGETS = {
  'draft-2020-12': 'jsonSchema2020-12',
  'draft-07': 'jsonSchema7',
} as const

function effectTarget(target: string) {
  if (target === 'draft-2020-12' || target === 'draft-07') return JSON_SCHEMA_TARGETS[target]
  throw new Error(`Effect Schema cannot describe a tool schema as ${target} JSON Schema.`)
}

function jsonSchemaFor(schema: Schema.Top, target: string) {
  return makeJsonSchema(schema, effectTarget(target))
}

function cachedJsonSchema(schema: Schema.Top) {
  const generated = new Map<string, ReturnType<typeof jsonSchemaFor>>()
  return ({ target }: { readonly target: string }) => {
    const cached = generated.get(target)
    if (cached) return cached
    const jsonSchema = jsonSchemaFor(schema, target)
    generated.set(target, jsonSchema)
    return jsonSchema
  }
}

/**
 * Standard Schema validation that reports every issue with its path and the message Effect 3's
 * `Schema.standardSchemaV1` gave, which MCP clients and models see when a call is refused.
 */
function standardValidation<A, I>(schema: Schema.Codec<A, I>, parseOptions: ParseOptions) {
  const decode = Schema.decodeUnknownResult(schema, {
    errors: 'all',
    ...parseOptions,
    reportInput: true,
  })
  const standard: StandardSchemaWithJSON<I, A>['~standard'] = {
    version: 1,
    vendor: 'effect',
    validate: (value: unknown) => {
      const decoded = decode(value)
      if (Result.isSuccess(decoded)) return { value: decoded.success }
      return {
        issues: formatIssues(decoded.failure.issue).map((issue) => ({
          path: issue.path,
          message: issue.message,
        })),
      }
    },
    jsonSchema: { input: () => ({}), output: () => ({}) },
  }
  return standard
}

/**
 * An Effect Schema as the MCP SDK's `StandardSchemaWithJSON`: Standard Schema validation, and
 * Standard JSON Schema as Effect 3's `JSONSchema.make` wrote it (`makeJsonSchema`): the input side
 * is the schema itself, which JSON Schema describes from its encoded side, and the output side its
 * `Schema.toType`. Handler arguments are `Schema.Type`.
 */
export function standardSchemaWithJson<A, I>(
  schema: Schema.Codec<A, I>,
  parseOptions: ParseOptions = MCP_SCHEMA_PARSE_OPTIONS,
) {
  const standard = standardValidation(schema, parseOptions)
  const result: StandardSchemaWithJSON<I, A> = {
    '~standard': {
      ...standard,
      jsonSchema: {
        input: cachedJsonSchema(schema),
        output: cachedJsonSchema(Schema.toType(schema)),
      },
    },
  }
  return result
}

/**
 * `accepted`'s validation with `advertised`'s JSON Schema: a tool can list fewer inputs than it
 * validates, so a call outside the list reaches the handler's own, clearer refusal.
 */
export function withAdvertisedJsonSchema<I, A>(
  accepted: StandardSchemaWithJSON<I, A>,
  advertised: StandardSchemaWithJSON,
) {
  const result: StandardSchemaWithJSON<I, A> = {
    '~standard': { ...accepted['~standard'], jsonSchema: advertised['~standard'].jsonSchema },
  }
  return result
}
