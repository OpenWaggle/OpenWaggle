/**
 * Effect 4 schema issues, worded the way Effect 3's `ParseResult` formatters worded them.
 *
 * OpenWaggle shows these messages to people and models: invalid extension manifests, settings
 * and project files, IPC payloads, MCP tool calls and Agent definitions. Effect 4 reports the
 * same failures in different words (`Missing key` instead of `is missing`), so this module keeps
 * Effect 3's text: `formatIssues` is its `ArrayFormatter` and `formatIssueTree` its
 * `TreeFormatter`. An issue only carries the value that failed when the decode ran with
 * `reportInput: true`.
 */
import type * as SchemaAST from 'effect/SchemaAST'
import type * as SchemaIssue from 'effect/SchemaIssue'
import { checksOf, formatAst, formatPath, formatWithChecks } from './schema-issue-format.js'
import {
  filterMessage,
  firstFailedChecks,
  forbiddenMessage,
  invalidValueMessage,
  type IssueFormatOptions,
  type IssueKind,
  typeMessage,
  unexpectedMessage,
  unmatchedUnion,
} from './schema-issue-messages.js'

export interface FormattedIssue {
  readonly _tag: IssueKind
  readonly path: readonly PropertyKey[]
  readonly message: string
}

type IssueTag = SchemaIssue.Issue['_tag']

type IssueByTag = { readonly [K in IssueTag]: Extract<SchemaIssue.Issue, { readonly _tag: K }> }

/** One handler per kind of issue, each given the issue narrowed to its kind. */
type IssueHandlers<Context, Out> = {
  readonly [K in IssueTag]: (issue: IssueByTag[K], context: Context) => Out
}

function handleTag<K extends IssueTag, Context, Out>(
  handlers: IssueHandlers<Context, Out>,
  tag: K,
  issue: IssueByTag[K],
  context: Context,
) {
  return handlers[tag](issue, context)
}

function handleIssue<Context, Out>(
  handlers: IssueHandlers<Context, Out>,
  issue: SchemaIssue.Issue,
  context: Context,
) {
  return handleTag(handlers, issue._tag, issue, context)
}

interface ArrayContext {
  readonly path: readonly PropertyKey[]
  readonly ast: SchemaAST.AST | undefined
  readonly options: IssueFormatOptions
}

function issuesAt(issue: SchemaIssue.Issue, context: ArrayContext) {
  return handleIssue(ARRAY_HANDLERS, issue, context)
}

const ARRAY_HANDLERS: IssueHandlers<ArrayContext, FormattedIssue[]> = {
  InvalidType: (issue, { path, options }) => [
    { _tag: 'Type', path, message: typeMessage(issue.ast, issue, options) },
  ],
  InvalidValue: (issue, { path }) => [
    { _tag: 'Transformation', path, message: invalidValueMessage(issue) },
  ],
  MissingKey: (_issue, { path }) => [{ _tag: 'Missing', path, message: 'is missing' }],
  UnexpectedKey: (issue, { path }) => [
    { _tag: 'Unexpected', path, message: unexpectedMessage(issue.ast) },
  ],
  Forbidden: (issue, { path }) => [{ _tag: 'Forbidden', path, message: forbiddenMessage(issue) }],
  OneOf: (issue, { path, options }) => [
    { _tag: 'Type', path, message: typeMessage(issue.ast, issue, options) },
  ],
  Pointer: (issue, context) =>
    issuesAt(issue.issue, { ...context, path: [...context.path, ...issue.path], ast: undefined }),
  Filter: (issue, context) => {
    // A filter that names a path reports the issue there, as Effect 3's refinements did.
    if (issue.issue._tag === 'Pointer' || issue.issue._tag === 'Composite') {
      return issuesAt(issue.issue, context).map((entry) =>
        entry._tag === 'Transformation' ? { ...entry, _tag: 'Type' } : entry,
      )
    }
    const { message } = filterMessage(context.ast, issue)
    return [{ _tag: 'Refinement', path: context.path, message }]
  },
  Encoding: (issue, context) => issuesAt(issue.issue, { ...context, ast: issue.ast }),
  Composite: (issue, context) =>
    firstFailedChecks(issue).flatMap((child) => issuesAt(child, { ...context, ast: issue.ast })),
  AnyOf: (issue, context) =>
    issue.issues.length === 0
      ? unmatchedUnion(issue.ast, issue, context.options).map((member) => ({
          _tag: member.kind,
          path: [...context.path, ...member.path],
          message: member.message,
        }))
      : issue.issues.flatMap((child) => issuesAt(child, { ...context, ast: issue.ast })),
}

/** Effect 3's `ArrayFormatter`: one issue per failure, each with its path. */
export function formatIssues(root: SchemaIssue.Issue, options: IssueFormatOptions = {}) {
  return issuesAt(root, { path: [], ast: undefined, options })
}

interface Tree {
  readonly value: string
  readonly forest: readonly Tree[]
}

function tree(value: string, forest: readonly Tree[] = []) {
  return { value, forest }
}

function draw(indentation: string, forest: readonly Tree[]): string {
  return forest
    .map((node, index) => {
      const isLast = index === forest.length - 1
      const next = indentation + (forest.length > 1 && !isLast ? '│  ' : '   ')
      return `${indentation}${isLast ? '└' : '├'}─ ${node.value}${draw(next, node.forest)}`
    })
    .join('')
}

/**
 * Effect 3 nested one refinement per check: a value that failed check `failed` of a node printed
 * a "From side refinement failure" step for every later check, and a value of the wrong type
 * printed one for every check.
 */
function refinementSteps(ast: SchemaAST.AST, failed: number, leaf: Tree, predicate: boolean) {
  let current = leaf
  if (predicate) {
    current = tree(formatWithChecks(ast, failed + 1), [
      tree('Predicate refinement failure', [current]),
    ])
  }
  for (let count = predicate ? failed + 1 : failed; count < checksOf(ast).length; count += 1) {
    current = tree(formatWithChecks(ast, count + 1), [
      tree('From side refinement failure', [current]),
    ])
  }
  return current
}

interface TreeContext {
  readonly ast: SchemaAST.AST | undefined
  readonly options: IssueFormatOptions
}

function treeOf(issue: SchemaIssue.Issue, context: TreeContext) {
  return handleIssue(TREE_HANDLERS, issue, context)
}

/** The tree Effect 3 printed for a value no member of a union could take. */
function unmatchedTree(issue: SchemaIssue.AnyOf, options: IssueFormatOptions) {
  const members = unmatchedUnion(issue.ast, issue, options)
  const [first] = members
  if (members.length === 1 && first !== undefined && first.expected === undefined) {
    return tree(first.message)
  }
  const nodes = members.map((member) => {
    const leaf = tree(member.message)
    if (member.expected === undefined) return leaf
    return tree(member.expected, [tree(formatPath(member.path), [leaf])])
  })
  return tree(formatAst(issue.ast), nodes)
}

const TREE_HANDLERS: IssueHandlers<TreeContext, Tree> = {
  InvalidType: (issue, { options }) =>
    refinementSteps(issue.ast, 0, tree(typeMessage(issue.ast, issue, options)), false),
  InvalidValue: (issue) => tree(invalidValueMessage(issue)),
  MissingKey: () => tree('is missing'),
  UnexpectedKey: (issue) => tree(unexpectedMessage(issue.ast)),
  Forbidden: (issue) => tree(forbiddenMessage(issue)),
  OneOf: (issue, { options }) => tree(typeMessage(issue.ast, issue, options)),
  Pointer: (issue, context) =>
    tree(formatPath(issue.path), [treeOf(issue.issue, { ...context, ast: undefined })]),
  Filter: (issue, context) => {
    if (issue.issue._tag === 'Pointer' || issue.issue._tag === 'Composite') {
      return treeOf(issue.issue, context)
    }
    const { ast } = context
    const { message, annotated } = filterMessage(ast, issue)
    if (ast === undefined || annotated) return tree(message)
    return refinementSteps(ast, checksOf(ast).indexOf(issue.filter), tree(message), true)
  },
  Encoding: (issue, context) =>
    tree(formatAst(issue.ast), [
      tree(
        issue.issue._tag === 'InvalidValue'
          ? 'Transformation process failure'
          : 'Encoded side transformation failure',
        [treeOf(issue.issue, { ...context, ast: issue.ast })],
      ),
    ]),
  Composite: (issue, context) => {
    const children = firstFailedChecks(issue)
    const [only] = children
    const inner = { ...context, ast: issue.ast }
    if (children.length === 1 && only._tag === 'Filter') return treeOf(only, inner)
    return tree(
      formatAst(issue.ast),
      children.map((child) => treeOf(child, inner)),
    )
  },
  AnyOf: (issue, context) =>
    issue.issues.length > 0
      ? tree(
          formatAst(issue.ast),
          issue.issues.map((child) => treeOf(child, { ...context, ast: issue.ast })),
        )
      : unmatchedTree(issue, context.options),
}

/** Effect 3's `TreeFormatter`: the message a failed decode's error carried. */
export function formatIssueTree(root: SchemaIssue.Issue, options: IssueFormatOptions = {}) {
  const top = treeOf(root, { ast: undefined, options })
  return top.value + draw('\n', top.forest)
}
