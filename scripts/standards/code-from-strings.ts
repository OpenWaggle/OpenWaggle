import { parseSync } from 'vite'
import {
  arrayField,
  type AstNode,
  constantString,
  field,
  identifierName,
  isAstNode,
  nodeField,
} from '../support/estree'
import { withoutCommentLines } from './comment-stripping'
import type { Violation } from './violation'

/**
 * Two ways code ends up running from something other than a typed module the build checks:
 *
 * - A worker started from source text: `new Worker(source, { eval: true })` or a `data:` URL
 *   module. Worker code is a typed entry the main build emits (scripts/vite/main-worker-entries.ts)
 *   and starts by path (.agents/standards.md, Electron runtime).
 * - A script's hand-written "am I the script being run?" check against `process.argv[1]`, in any of
 *   the shapes scripts had (`pathToFileURL(argv[1])`, `argv[1] === fileURLToPath(...)`,
 *   `path.resolve`, `endsWith`). Each is false when the script is started through a symlink or a
 *   Windows short name, so the script exits 0 having done nothing: a gate that passes without
 *   running. scripts/support/direct-invocation.ts resolves both sides, so a script reads
 *   `process.argv[1]` only there.
 *
 * Each file is parsed and its syntax tree read, so strings, comments, types and destructures of
 * other arguments cannot be mistaken for either. A file that does not parse gets the text match.
 * The check is syntactic and best effort: it follows no variable, so a data: URL built in one and
 * passed to a Worker later, or `process.argv` read through an alias, gets past it. Review the rest.
 */
const CODE_FILE = /\.(?:[cm]?[jt]s|tsx)$/u
const CHECKED_ROOTS = ['src/', 'scripts/', 'packages/']

/** Text fallbacks for a file that does not parse. */
const EVAL_WORKER = /\beval\s*:\s*(?!false\b)[^\s,}]/u
const DATA_URL_MODULE = /\bnew\s+(?:[\w$]+\.)*Worker\s*\(\s*(?:new\s+URL\s*\(\s*)?["'`]data:/u
const SCRIPT_PATH_ARGUMENT =
  /\bprocess\.argv\s*(?:\?\.)?(?:\[\s*1\s*\]|(?:\?\.)?\.?at\s*(?:\?\.)?\(\s*1\s*\))|\[\s*,\s*[\w$]+[^\]]*\]\s*=\s*process\.argv(?![\w$.?[])/u
/** A JavaScript module as a `data:` URL, which only code running source text needs. */
const DATA_SCRIPT_URL = /^data:(?:text|application)\/(?:java|ecma)script\b/iu

/**
 * Scripts that may read `process.argv[1]`: the helper, and the Pi bundle smoke entry, which finds
 * the files bundled beside it from its own path and never decides whether to run from it.
 */
const SCRIPT_PATH_READERS = new Set([
  'scripts/support/direct-invocation.ts',
  'scripts/support/pi-main-bundle-smoke-entry.ts',
])

function isCheckedCode(file: string) {
  return (
    CODE_FILE.test(file) &&
    CHECKED_ROOTS.some((root) => file.startsWith(root)) &&
    !file.includes('__tests__') &&
    !file.includes('/node_modules/')
  )
}

/** `process.argv`. */
function isProcessArgv(node: AstNode | undefined) {
  return (
    node?.type === 'MemberExpression' &&
    field(node, 'computed') !== true &&
    identifierName(nodeField(node, 'object')) === 'process' &&
    identifierName(nodeField(node, 'property')) === 'argv'
  )
}

function isOne(node: AstNode | undefined) {
  return node?.type === 'Literal' && (field(node, 'value') === 1 || field(node, 'value') === '1')
}

/** `[, script] = process.argv` or `{ 1: script } = process.argv`. */
function patternReadsScriptPath(pattern: AstNode | undefined) {
  if (pattern?.type === 'ArrayPattern') return isAstNode(arrayField(pattern, 'elements')[1])
  if (pattern?.type !== 'ObjectPattern') return false
  return arrayField(pattern, 'properties').some(
    (property) => isAstNode(property) && isOne(nodeField(property, 'key')),
  )
}

/** `process.argv[1]`, `process.argv.at(1)`, or a destructure of it, optional chains included. */
function readsScriptPath(node: AstNode) {
  if (node.type === 'MemberExpression') {
    return isProcessArgv(unwrap(nodeField(node, 'object'))) && isOne(nodeField(node, 'property'))
  }
  if (node.type === 'CallExpression') {
    const callee = nodeField(node, 'callee')
    return (
      callee?.type === 'MemberExpression' &&
      isProcessArgv(unwrap(nodeField(callee, 'object'))) &&
      identifierName(nodeField(callee, 'property')) === 'at' &&
      isOne(arrayField(node, 'arguments').find(isAstNode))
    )
  }
  if (node.type === 'VariableDeclarator') {
    return (
      isProcessArgv(unwrap(nodeField(node, 'init'))) &&
      patternReadsScriptPath(nodeField(node, 'id'))
    )
  }
  if (node.type === 'AssignmentExpression') {
    return (
      isProcessArgv(unwrap(nodeField(node, 'right'))) &&
      patternReadsScriptPath(nodeField(node, 'left'))
    )
  }
  return false
}

/** Expression wrappers that do not change the value: parentheses, `as`, `satisfies`, `!`, `<T>`. */
const VALUE_WRAPPERS = new Set([
  'ParenthesizedExpression',
  'TSAsExpression',
  'TSSatisfiesExpression',
  'TSNonNullExpression',
  'TSTypeAssertion',
])

function unwrap(node: unknown) {
  let current = isAstNode(node) ? node : undefined
  while (current !== undefined && VALUE_WRAPPERS.has(current.type)) {
    current = nodeField(current, 'expression')
  }
  return current
}

/** A string's text, or a template's text up to its first substitution (`data:…${code}`). */
function leadingText(node: AstNode | undefined): string | undefined {
  if (node?.type === 'BinaryExpression' && field(node, 'operator') === '+') {
    return leadingText(unwrap(nodeField(node, 'left')))
  }
  const constant = constantString(node)
  if (constant !== undefined || node?.type !== 'TemplateLiteral') return constant
  const [quasi] = arrayField(node, 'quasis')
  const value = isAstNode(quasi) ? field(quasi, 'value') : undefined
  if (typeof value !== 'object' || value === null || !('cooked' in value)) return undefined
  return typeof value.cooked === 'string' ? value.cooked : undefined
}

function isWorkerCallee(callee: AstNode | undefined) {
  if (identifierName(callee) === 'Worker') return true
  return (
    callee?.type === 'MemberExpression' &&
    identifierName(nodeField(callee, 'property')) === 'Worker'
  )
}

/** `'data:…'`, a template starting `data:`, or `new URL(…)` of one. */
function isDataUrl(node: AstNode | undefined) {
  if (leadingText(node)?.startsWith('data:') === true) return true
  if (
    node?.type !== 'NewExpression' ||
    identifierName(unwrap(nodeField(node, 'callee'))) !== 'URL'
  ) {
    return false
  }
  return leadingText(unwrap(arrayField(node, 'arguments')[0]))?.startsWith('data:') === true
}

/**
 * An object literal with `eval` set to anything but `false`, wherever it is: options are often
 * built in a variable before they reach the Worker. A destructure or a type is not an object
 * literal, so `const { eval: run } = options` and `{ eval: boolean }` pass.
 */
function enablesEval(node: AstNode) {
  if (node.type !== 'ObjectExpression') return false
  return arrayField(node, 'properties').some((property) => {
    // A method named eval (`{ eval() {} }`) is not the option, nor a key computed from a variable
    // named eval (`{ [eval]: 1 }`); a computed string (`{ ['eval']: true }`) is.
    if (!isAstNode(property) || property.type !== 'Property') return false
    if (field(property, 'method') === true) return false
    const key = nodeField(property, 'key')
    const computed = field(property, 'computed') === true
    const named = (!computed && identifierName(key) === 'eval') || constantString(key) === 'eval'
    const value = unwrap(nodeField(property, 'value'))
    return named && !(value?.type === 'Literal' && field(value, 'value') === false)
  })
}

/** `new Worker(…)` (or `new x.Worker(…)`) of a `data:` URL, an `eval` option, or a JavaScript `data:` URL. */
function runsSourceText(node: AstNode) {
  if (enablesEval(node)) return true
  if (node.type === 'NewExpression' && isWorkerCallee(unwrap(nodeField(node, 'callee')))) {
    return isDataUrl(unwrap(arrayField(node, 'arguments')[0]))
  }
  return DATA_SCRIPT_URL.test(leadingText(node) ?? '')
}

function childNodes(node: AstNode) {
  return Object.keys(node)
    .filter((key) => key !== 'type')
    .map((key) => field(node, key))
}

/** What the syntax tree of `contents` holds, or undefined when it does not parse. */
function parsedFindings(file: string, contents: string) {
  const parsed = parseSync(file, contents)
  if (parsed.errors.length > 0) return undefined
  const found = { sourceText: false, scriptPath: false }
  const pending: unknown[] = [parsed.program]
  while (pending.length > 0) {
    const value = pending.pop()
    if (Array.isArray(value)) {
      const items: readonly unknown[] = value
      pending.push(...items)
      continue
    }
    if (!isAstNode(value)) continue
    found.sourceText ||= runsSourceText(value)
    found.scriptPath ||= readsScriptPath(value)
    pending.push(...childNodes(value).filter((child) => typeof child === 'object'))
  }
  return found
}

function textFindings(file: string, contents: string) {
  const source = withoutCommentLines(contents, file)
  return {
    sourceText: EVAL_WORKER.test(source) || DATA_URL_MODULE.test(source),
    scriptPath: SCRIPT_PATH_ARGUMENT.test(source),
  }
}

export function collectCodeFromStringsViolations(file: string, contents: string) {
  const normalized = file.replaceAll('\\', '/')
  if (!isCheckedCode(normalized)) return []
  const found = parsedFindings(normalized, contents) ?? textFindings(normalized, contents)
  const violations: Violation[] = []
  if (found.sourceText) {
    violations.push({
      file: normalized,
      message:
        'Never run a worker from source text (the eval option or a data: URL). Write a typed worker entry, add it to MAIN_WORKER_ENTRIES (scripts/vite/main-worker-entries.ts) and start it by path with its values in workerData.',
    })
  }
  if (
    normalized.startsWith('scripts/') &&
    !SCRIPT_PATH_READERS.has(normalized) &&
    found.scriptPath
  ) {
    violations.push({
      file: normalized,
      message:
        'A script that checks its own path argument (argv[1]) to decide whether to run is false through a symlink, so it exits 0 without running. Use isInvokedDirectly or runWhenInvokedDirectly (scripts/support/direct-invocation.ts).',
    })
  }
  return violations
}
