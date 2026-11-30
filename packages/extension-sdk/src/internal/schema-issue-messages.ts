/**
 * The messages Effect 3's `ParseResult` formatters gave each kind of schema issue, including the
 * failures it reported for a value no member of a union could take.
 */
import * as SchemaAST from 'effect/SchemaAST'
import type * as SchemaIssue from 'effect/SchemaIssue'
import {
  annotationString,
  checksOf,
  formatAst,
  formatUnknown,
  formatWithChecks,
} from './schema-issue-format.js'

/** The kind of failure, named as Effect 3 named its issues. */
export type IssueKind =
  | 'Type'
  | 'Missing'
  | 'Unexpected'
  | 'Forbidden'
  | 'Refinement'
  | 'Transformation'
  | 'Composite'

export interface IssueFormatOptions {
  /**
   * The expectation to print for a value of the wrong type instead of the whole schema, or
   * `undefined` to print the schema.
   */
  readonly expected?: (ast: SchemaAST.AST) => string | undefined
}

/**
 * The message annotation that answers a value of the wrong type: the outermost check's, as Effect
 * 3 used a refinement's message for a value its base type refused, else the node's own.
 */
function ownMessage(ast: SchemaAST.AST) {
  const checks = checksOf(ast)
  for (let index = checks.length - 1; index >= 0; index -= 1) {
    const message = annotationString(checks[index]?.annotations, 'message')
    if (message !== undefined) return message
  }
  return annotationString(ast.annotations, 'message')
}

export function typeMessage(
  ast: SchemaAST.AST,
  issue: SchemaIssue.Issue,
  options: IssueFormatOptions,
) {
  const message = ownMessage(ast)
  if (message !== undefined) return message
  const expected = options.expected?.(ast) ?? formatWithChecks(ast, 0)
  return `Expected ${expected}, actual ${formatUnknown(issue.input)}`
}

export function invalidValueMessage(issue: SchemaIssue.InvalidValue) {
  return (
    annotationString(issue.annotations, 'message') ??
    `Expected ${formatUnknown(issue.input)} to be valid`
  )
}

export function forbiddenMessage(issue: SchemaIssue.Forbidden) {
  return annotationString(issue.annotations, 'message') ?? 'is forbidden'
}

/** What a failed check expected: its description, title or identifier, or the filtered schema. */
function checkExpectation(ast: SchemaAST.AST | undefined, check: SchemaAST.Check<unknown>) {
  const annotations = check.annotations
  const expected =
    annotationString(annotations, 'description') ??
    annotationString(annotations, 'title') ??
    annotationString(annotations, 'identifier')
  if (expected !== undefined) return expected
  if (ast === undefined) return '{ unknown | filter }'
  return `{ ${formatWithChecks(ast, checksOf(ast).indexOf(check))} | filter }`
}

export function filterMessage(ast: SchemaAST.AST | undefined, issue: SchemaIssue.Filter) {
  const own = annotationString(issue.filter.annotations, 'message')
  if (own !== undefined) return { message: own, annotated: true }
  const inner = issue.issue
  const innerMessage =
    inner._tag === 'InvalidValue' ? annotationString(inner.annotations, 'message') : undefined
  return {
    message:
      innerMessage ??
      `Expected ${checkExpectation(ast, issue.filter)}, actual ${formatUnknown(issue.input)}`,
    annotated: false,
  }
}

/** The required literal-valued keys Effect 3 used to pick a union member (`getLiterals`). */
function memberLiterals(
  ast: SchemaAST.AST,
): readonly (readonly [PropertyKey, SchemaAST.Literal])[] {
  const encoded = ast.encoding?.[ast.encoding.length - 1]?.to
  if (encoded !== undefined) return memberLiterals(encoded)
  if (ast._tag !== 'Objects') return []
  const out: (readonly [PropertyKey, SchemaAST.Literal])[] = []
  for (const property of ast.propertySignatures) {
    const link = property.type.encoding?.[property.type.encoding.length - 1]?.to
    const type = link ?? property.type
    if (type._tag === 'Literal' && property.type.context?.isOptional !== true) {
      out.push([property.name, type])
    }
  }
  return out
}

interface SearchKey {
  readonly buckets: Map<string, SchemaAST.AST[]>
  readonly literals: SchemaAST.Literal[]
  readonly candidates: SchemaAST.AST[]
}

/** Effect 3's `getSearchTree`: union members by the literal values of their keys. */
function searchTree(members: readonly SchemaAST.AST[]) {
  const keys = new Map<PropertyKey, SearchKey>()
  const candidates: SchemaAST.AST[] = []
  const otherwise: SchemaAST.AST[] = []
  for (const member of members) {
    const tags = memberLiterals(member)
    if (tags.length === 0) {
      otherwise.push(member)
      continue
    }
    candidates.push(member)
    for (let index = 0; index < tags.length; index += 1) {
      const tag = tags[index]
      if (tag === undefined) continue
      const [name, literal] = tag
      const hash = String(literal.literal)
      const key: SearchKey = keys.get(name) ?? { buckets: new Map(), literals: [], candidates: [] }
      keys.set(name, key)
      const bucket = key.buckets.get(hash)
      if (bucket !== undefined) {
        if (index < tags.length - 1) continue
        bucket.push(member)
      } else {
        key.buckets.set(hash, [member])
      }
      key.literals.push(literal)
      key.candidates.push(member)
      if (bucket === undefined) break
    }
  }
  return { keys, candidates, otherwise }
}

function unionOf(members: readonly SchemaAST.AST[], options?: SchemaAST.UnionOptions) {
  const [only] = members
  if (members.length === 1 && only !== undefined) return only
  return new SchemaAST.Union(members, options)
}

/** One failure Effect 3 reported for a union member, with the schema its tree printed above it. */
export interface UnmatchedMember {
  readonly path: readonly PropertyKey[]
  readonly kind: IssueKind
  readonly message: string
  readonly expected: string | undefined
}

/** The failures at the literal keys of an object no tagged member of a union accepted. */
function unmatchedKeys(union: SchemaAST.Union, keys: Map<PropertyKey, SearchKey>, input: object) {
  const out: UnmatchedMember[] = []
  for (const [name, key] of keys) {
    const literals = unionOf(key.literals)
    const expected =
      key.candidates.length === union.types.length
        ? `{ readonly ${String(name)}: ${formatAst(literals)} }`
        : formatAst(unionOf(key.candidates, union.options))
    if (Object.hasOwn(input, name)) {
      const value: unknown = Reflect.get(input, name)
      if (key.buckets.has(String(value))) continue
      out.push({
        path: [name],
        kind: 'Type',
        message: `Expected ${formatAst(literals)}, actual ${formatUnknown(value)}`,
        expected,
      })
    } else {
      out.push({ path: [name], kind: 'Missing', message: 'is missing', expected })
    }
  }
  return out
}

/**
 * The failures Effect 3 reported for a value no member of a union could take. It picked members
 * by the literal keys of the value; a value with a wrong or missing key failed at that key, and a
 * value that is no object failed once for those members, as their union. Every other member it
 * tried, failing on its own. Effect 4 reports none, having ruled every member out by type.
 */
export function unmatchedUnion(
  ast: SchemaAST.AST,
  issue: SchemaIssue.Issue,
  options: IssueFormatOptions,
): readonly UnmatchedMember[] {
  const own = (member: SchemaAST.AST) =>
    ({
      path: [],
      kind: 'Type',
      message: typeMessage(member, issue, options),
      expected: undefined,
    }) satisfies UnmatchedMember
  if (ast._tag !== 'Union' || ownMessage(ast) !== undefined) return [own(ast)]
  const tree = searchTree(ast.types)
  const input = issue.input
  let out: readonly UnmatchedMember[] = []
  if (tree.keys.size > 0) {
    out =
      typeof input === 'object' && input !== null
        ? unmatchedKeys(ast, tree.keys, input)
        : [
            own(
              tree.candidates.length === ast.types.length
                ? ast
                : unionOf(tree.candidates, ast.options),
            ),
          ]
  }
  // A member that is itself a union failed through its own members, as Effect 3 tried it.
  const others = tree.otherwise.flatMap((member) =>
    member._tag === 'Union' && ownMessage(member) === undefined
      ? unmatchedUnion(member, issue, options)
      : [own(member)],
  )
  return [...out, ...others]
}

/** Effect 3's message for a key or index a struct or tuple does not declare. */
export function unexpectedMessage(ast: SchemaAST.AST) {
  if (ast._tag === 'Arrays') {
    const indexes = ast.elements.map((_, index) => index).join(' | ')
    return `is unexpected, expected: ${indexes === '' ? 'never' : indexes}`
  }
  if (ast._tag !== 'Objects') return 'is unexpected'
  const expected = [
    ...ast.indexSignatures.map((signature) => formatAst(signature.parameter)),
    ...ast.propertySignatures.map((property) =>
      typeof property.name === 'symbol' ? String(property.name) : JSON.stringify(property.name),
    ),
  ]
  return `is unexpected, expected: ${expected.length === 0 ? 'never' : expected.join(' | ')}`
}

/** Effect 3 stopped at the first failed refinement of a value; Effect 4 can report several. */
export function firstFailedChecks(issue: SchemaIssue.Composite) {
  return issue.issues.every((child) => child._tag === 'Filter')
    ? issue.issues.slice(0, 1)
    : issue.issues
}
