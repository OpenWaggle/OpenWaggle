import { decodeUnknownResult } from './schema-decode.js'
import * as Result from 'effect/Result'
import type * as Schema from 'effect/Schema'
import * as SchemaAST from 'effect/SchemaAST'
import { formatIssues } from './schema-issues.js'
import type { ExtensionValidationIssue, ExtensionValidationResult } from '../validation-types.js'

type AnySchema = Schema.Top

export type SchemaType<TSchema extends AnySchema> = Schema.Schema.Type<TSchema>

const ROOT_ISSUE_PATH = '(root)'

/** The host's diagnostic path: field names and array indexes joined by dots. */
function formatIssuePath(path: readonly PropertyKey[]) {
  const joinedPath = path.map(String).join('.')
  return joinedPath.length > 0 ? joinedPath : ROOT_ISSUE_PATH
}

/**
 * Effect's message for a value of the wrong type spells out the whole expected schema, so a
 * manifest that is not an object gets a message several kilobytes long. For an object or an array,
 * say which it should be instead; every other message stays Effect's.
 */
function structuralExpectation(ast: SchemaAST.AST) {
  if (SchemaAST.isObjects(ast)) return 'an object'
  if (SchemaAST.isArrays(ast)) return 'an array'
  return undefined
}

/** The path of an issue that no field path locates: reading the value itself threw. */
const UNREADABLE_ISSUE_PATH = ''

function thrownMessage(error: unknown) {
  if (error instanceof Error) return error.message
  return typeof error === 'string' ? error : 'an unknown error'
}

function decodeWithSchema<TValue, TEncoded>(
  schema: Schema.Codec<TValue, TEncoded, never, unknown>,
  value: unknown,
  options: { readonly onExcessProperty?: 'ignore' | 'error' },
) {
  const decoded = decodeUnknownResult(schema, {
    errors: 'all',
    reportInput: true,
    ...options,
  })(value)
  if (Result.isSuccess(decoded)) {
    return { success: true, value: decoded.success } satisfies ExtensionValidationResult<TValue>
  }
  return {
    success: false,
    issues: formatIssues(decoded.failure.issue, { expected: structuralExpectation }).map(
      (issue) => ({ path: formatIssuePath(issue.path), message: issue.message }),
    ),
  } satisfies ExtensionValidationResult<TValue>
}

/**
 * Decodes `value`, returning the decoded value or every issue. It never throws: a value whose
 * reading throws, such as a throwing getter or a Proxy, is one issue with an empty path.
 */
export function validateWithSchema<TValue, TEncoded>(
  schema: Schema.Codec<TValue, TEncoded, never, unknown>,
  value: unknown,
  options: { readonly onExcessProperty?: 'ignore' | 'error' } = {},
) {
  try {
    return decodeWithSchema(schema, value, options)
  } catch (error) {
    return {
      success: false,
      issues: [
        {
          path: UNREADABLE_ISSUE_PATH,
          message: `Could not read the value: ${thrownMessage(error)}`,
        },
      ],
    } satisfies ExtensionValidationResult<TValue>
  }
}

/** An issue as one line, `path: message`, the way the broker reports invalid payloads. */
export function formatValidationIssue(issue: ExtensionValidationIssue) {
  return `${issue.path}: ${issue.message}`
}
