/**
 * The in-process and in-page sinks the code-from-strings rule knows (scripts/standards/code-from-strings.ts):
 * calls that run JavaScript handed to them as text. A string that only reaches a file, a parser or
 * an assertion is data and is never flagged here; only its arrival at one of these calls is.
 */
import {
  arrayField,
  type AstNode,
  constantString,
  field,
  identifierName,
  isAstNode,
  nodeField,
} from '../support/estree'
import {
  argumentsOf,
  calleeName,
  isCall,
  isGlobal,
  isGlobalMember,
  isStringLike,
  leadingText,
  mayHold,
  propertyName,
  propertyValue,
  sequenceValue,
  type SiteContext,
  stringText,
  unwrap,
} from './code-from-strings-syntax'

export type SinkKind =
  | 'eval-call'
  | 'function-constructor'
  | 'node-vm'
  | 'execute-javascript'
  | 'page-evaluate-string'
  | 'cdp-evaluate-string'
  | 'timer-string'
  | 'javascript-blob'
  | 'data-url-import'
  | 'worker-source-text'

const EVAL = new Set(['eval'])
const FUNCTION_CONSTRUCTORS = new Set([
  'Function',
  'AsyncFunction',
  'GeneratorFunction',
  'AsyncGeneratorFunction',
])
const VM_MODULES = new Set(['vm', 'node:vm'])
const EXECUTE_JAVASCRIPT = new Set(['executeJavaScript', 'executeJavaScriptInIsolatedWorld'])
/** Page methods that take the page function as text or as a typed function, by argument index. */
const PAGE_FUNCTION_ARGUMENT = new Map([
  ['evaluate', 0],
  ['evaluateHandle', 0],
  ['waitForFunction', 0],
  ['evaluateOnNewDocument', 0],
  ['addInitScript', 0],
  ['addScriptTag', 0],
  ['$eval', 1],
  ['$$eval', 1],
])
/** CDP methods whose parameters hold source text, whatever builds it. */
const CDP_SOURCE_METHODS = new Set([
  'Runtime.evaluate',
  'Runtime.compileScript',
  'Page.addScriptToEvaluateOnNewDocument',
  'Debugger.evaluateOnCallFrame',
])
const CDP_SENDERS = new Set(['send', 'sendCommand'])
const TIMERS = new Set(['setTimeout', 'setInterval', 'setImmediate'])
const JAVASCRIPT_BLOBS = new Set(['Blob', 'File'])
const JAVASCRIPT_MIME = /^\s*(?:text|application)\/(?:x-)?(?:java|ecma|j|live)script\b/iu
const DATA_SCRIPT_URL = /^data:(?:text|application)\/(?:x-)?(?:java|ecma)script\b/iu
/** A key in these is a name, not a read of the variable `eval`. */
const KEYED_PARENTS = new Set([
  'Property',
  'MethodDefinition',
  'PropertyDefinition',
  'AccessorProperty',
  'TSPropertySignature',
  'TSMethodSignature',
  'TSAbstractPropertyDefinition',
  'TSAbstractMethodDefinition',
  'TSAbstractAccessorProperty',
])
/** Parents whose identifiers are labels, module names or types, never values. */
const NAME_PARENTS = new Set([
  'LabeledStatement',
  'BreakStatement',
  'ContinueStatement',
  'ImportSpecifier',
  'ExportSpecifier',
  'TSQualifiedName',
  'TSTypeReference',
  'TSTypeQuery',
  'TSEnumMember',
])
/** Source written in the code, not only a typed function's serialization (`${fn}`, `String(fn)`). */
const WRITTEN_SOURCE = /[^\s(){};]/u

function isName(context: SiteContext) {
  const { parent, key } = context
  if (parent === undefined) return false
  if (parent.type === 'MemberExpression') {
    return key === 'property' && field(parent, 'computed') !== true
  }
  if (KEYED_PARENTS.has(parent.type)) return key === 'key' && field(parent, 'computed') !== true
  return NAME_PARENTS.has(parent.type)
}

/** `eval(…)`, `(0, eval)(…)`, `globalThis.eval`, or `eval` handed on as a value. */
function readsEval(node: AstNode, context: SiteContext) {
  if (node.type === 'Identifier') return identifierName(node) === 'eval' && !isName(context)
  return isGlobalMember(node, EVAL)
}

/** `new Function(…)`, `Function(…)`, `Reflect.construct(Function, …)`, `fn.constructor('…')`. */
function constructsFunction(node: AstNode, context: SiteContext) {
  if (!isCall(node)) return false
  const callee = sequenceValue(unwrap(nodeField(node, 'callee')))
  const [first] = argumentsOf(node)
  if (isGlobal(callee, FUNCTION_CONSTRUCTORS)) return true
  if (callee?.type !== 'MemberExpression') return false
  const name = calleeName(node)
  if (name === 'constructor') return mayHold(first, context.bindings, isStringLike)
  const reflect = identifierName(unwrap(nodeField(callee, 'object'))) === 'Reflect'
  return (
    reflect && (name === 'construct' || name === 'apply') && isGlobal(first, FUNCTION_CONSTRUCTORS)
  )
}

function isVmModule(node: AstNode | undefined) {
  const name = constantString(unwrap(node))
  return name !== undefined && VM_MODULES.has(name)
}

/** Any import of `node:vm`, whose every runner takes source text. */
function importsVm(node: AstNode) {
  if (node.type === 'ImportDeclaration') {
    return field(node, 'importKind') !== 'type' && isVmModule(nodeField(node, 'source'))
  }
  if (
    node.type === 'ImportExpression' ||
    node.type === 'ExportAllDeclaration' ||
    node.type === 'ExportNamedDeclaration'
  ) {
    return isVmModule(nodeField(node, 'source'))
  }
  if (node.type === 'TSExternalModuleReference') return isVmModule(nodeField(node, 'expression'))
  if (node.type !== 'CallExpression' || identifierName(nodeField(node, 'callee')) !== 'require') {
    return false
  }
  return isVmModule(argumentsOf(node)[0])
}

/**
 * A value named as source text: a SCREAMING_CASE constant (`IPC_LOG_INSTALL`), or a name ending
 * in Expression, Script, Source or Code (`snapshotExpression()`, `input.expression`). A typed page
 * function is a camelCase function, so it passes.
 */
const CONSTANT_NAME = /^[A-Z][A-Z\d_]*$/u
const SOURCE_NAME = /(?:expression|script|source|code)$/iu

function namedAsSource(node: AstNode) {
  const name =
    identifierName(node) ??
    propertyName(node) ??
    (node.type === 'CallExpression' ? calleeName(node) : undefined)
  if (name === undefined) return false
  return (node.type === 'Identifier' && CONSTANT_NAME.test(name)) || SOURCE_NAME.test(name)
}

function isWrittenSource(node: AstNode) {
  return WRITTEN_SOURCE.test((stringText(node) ?? '').replaceAll('${}', ''))
}

/** `page.evaluate('…')`, `evaluate(SNAPSHOT_EXPRESSION)`, `addInitScript({ content })`; a typed function passes. */
function evaluatesPageString(node: AstNode, context: SiteContext) {
  if (node.type !== 'CallExpression') return false
  const callee = unwrap(nodeField(node, 'callee'))
  const index = PAGE_FUNCTION_ARGUMENT.get(calleeName(node) ?? '')
  if (callee?.type !== 'MemberExpression' || index === undefined) return false
  return mayHold(
    argumentsOf(node)[index],
    context.bindings,
    (value) =>
      isStringLike(value) || namedAsSource(value) || propertyValue(value, 'content') !== undefined,
  )
}

/** CDP `Runtime.evaluate`, or `Runtime.callFunctionOn` with a function written as text. */
function sendsCdpSource(node: AstNode, context: SiteContext) {
  if (node.type !== 'CallExpression' || !CDP_SENDERS.has(calleeName(node) ?? '')) return false
  const [method, parameters] = argumentsOf(node)
  const name = constantString(method)
  if (name !== undefined && CDP_SOURCE_METHODS.has(name)) return true
  if (name !== 'Runtime.callFunctionOn') return false
  return mayHold(parameters, context.bindings, (value) =>
    mayHold(propertyValue(value, 'functionDeclaration'), context.bindings, isWrittenSource),
  )
}

/** `setTimeout('…')`: the string form runs its text. */
function timesString(node: AstNode, context: SiteContext) {
  if (node.type !== 'CallExpression' || !TIMERS.has(calleeName(node) ?? '')) return false
  return mayHold(argumentsOf(node)[0], context.bindings, isStringLike)
}

/** `new Blob(parts, { type: 'text/javascript' })`, the source of a `blob:` script URL. */
function makesJavaScriptBlob(node: AstNode, context: SiteContext) {
  if (node.type !== 'NewExpression' || !JAVASCRIPT_BLOBS.has(calleeName(node) ?? '')) return false
  return argumentsOf(node).some((argument) =>
    mayHold(argument, context.bindings, (value) =>
      JAVASCRIPT_MIME.test(stringText(propertyValue(value, 'type')) ?? ''),
    ),
  )
}

function isDataUrlText(node: AstNode | undefined, context: SiteContext) {
  return mayHold(
    node,
    context.bindings,
    (value) => leadingText(value)?.startsWith('data:') === true,
  )
}

/** `import('data:…')`, `import … from 'data:…'`, `require('data:…')`. */
function importsDataUrl(node: AstNode, context: SiteContext) {
  if (node.type === 'ImportExpression' || node.type === 'ImportDeclaration') {
    return isDataUrlText(nodeField(node, 'source'), context)
  }
  if (node.type !== 'CallExpression' || identifierName(nodeField(node, 'callee')) !== 'require') {
    return false
  }
  return isDataUrlText(argumentsOf(node)[0], context)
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

/** `'data:…'`, a template starting `data:`, or `new URL(…)` of one. */
function isDataUrl(node: AstNode, context: SiteContext) {
  if (leadingText(node)?.startsWith('data:') === true) return true
  if (
    node.type !== 'NewExpression' ||
    identifierName(unwrap(nodeField(node, 'callee'))) !== 'URL'
  ) {
    return false
  }
  return isDataUrlText(argumentsOf(node)[0], context)
}

/**
 * A worker from source text: the `eval` option, `new Worker('data:…')`, or a JavaScript `data:`
 * URL with values spliced into it (`data:text/javascript,${code}`), which is code being built.
 */
function startsWorkerFromSource(node: AstNode, context: SiteContext) {
  if (enablesEval(node)) return true
  if (node.type === 'NewExpression' && calleeName(node) === 'Worker') {
    return mayHold(argumentsOf(node)[0], context.bindings, (value) => isDataUrl(value, context))
  }
  return (
    node.type === 'TemplateLiteral' &&
    arrayField(node, 'expressions').length > 0 &&
    DATA_SCRIPT_URL.test(leadingText(node) ?? '')
  )
}

const SINKS: readonly (readonly [SinkKind, (node: AstNode, context: SiteContext) => boolean])[] = [
  ['eval-call', readsEval],
  ['function-constructor', constructsFunction],
  ['node-vm', importsVm],
  [
    'execute-javascript',
    (node) => node.type === 'CallExpression' && EXECUTE_JAVASCRIPT.has(calleeName(node) ?? ''),
  ],
  ['page-evaluate-string', evaluatesPageString],
  ['cdp-evaluate-string', sendsCdpSource],
  ['timer-string', timesString],
  ['javascript-blob', makesJavaScriptBlob],
  ['data-url-import', importsDataUrl],
  ['worker-source-text', startsWorkerFromSource],
]

/** The sinks `node` is. */
export function sinkKinds(node: AstNode, context: SiteContext) {
  return SINKS.filter(([, test]) => test(node, context)).map(([kind]) => kind)
}
