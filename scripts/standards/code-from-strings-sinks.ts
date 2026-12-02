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
import { evaluatesPageString, sendsCdpSource } from './code-from-strings-page'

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
const FUNCTION_NODES = new Set(['FunctionExpression', 'ArrowFunctionExpression'])
const VM_MODULES = new Set(['vm', 'node:vm'])
/** Calls that load a module by name. */
const MODULE_LOADERS = new Set(['require', 'getBuiltinModule'])
const EXECUTE_JAVASCRIPT = new Set(['executeJavaScript', 'executeJavaScriptInIsolatedWorld'])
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
const DECLARED_FUNCTIONS = new Set(['TSDeclareFunction', 'FunctionDeclaration'])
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
function isName(context: SiteContext) {
  const { parent, key } = context
  if (parent === undefined) return false
  if (parent.type === 'MemberExpression') {
    return key === 'property' && field(parent, 'computed') !== true
  }
  if (KEYED_PARENTS.has(parent.type)) return key === 'key' && field(parent, 'computed') !== true
  // `declare function eval(…)` names an ambient declaration.
  if (DECLARED_FUNCTIONS.has(parent.type)) return key === 'id'
  return NAME_PARENTS.has(parent.type)
}

/** `eval(…)`, `(0, eval)(…)`, `globalThis.eval`, or `eval` handed on as a value. */
function readsEval(node: AstNode, context: SiteContext) {
  if (node.type === 'Identifier') return identifierName(node) === 'eval' && !isName(context)
  return isGlobalMember(node, EVAL)
}

/** A function's prototype: `Object.getPrototypeOf(async () => {})`, or a function itself. */
function isFunctionValue(node: AstNode, context: SiteContext) {
  if (FUNCTION_NODES.has(node.type)) return true
  if (node.type !== 'CallExpression' || calleeName(node) !== 'getPrototypeOf') return false
  return mayHold(argumentsOf(node)[0], context.bindings, (value) => FUNCTION_NODES.has(value.type))
}

/** `Function`, or a function's own constructor: `(async () => {}).constructor`. */
function isFunctionConstructor(node: AstNode, context: SiteContext) {
  if (isGlobal(node, FUNCTION_CONSTRUCTORS)) return true
  if (node.type !== 'MemberExpression' || propertyName(node) !== 'constructor') return false
  return mayHold(unwrap(nodeField(node, 'object')), context.bindings, (value) =>
    isFunctionValue(value, context),
  )
}

/**
 * `new Function(…)`, `Function(…)`, `Reflect.construct(Function, …)`, `fn.constructor('…')`, and
 * a constructor kept in a `const` (`const F = Object.getPrototypeOf(async () => {}).constructor`).
 */
function constructsFunction(node: AstNode, context: SiteContext) {
  if (!isCall(node)) return false
  const callee = sequenceValue(unwrap(nodeField(node, 'callee')))
  const [first] = argumentsOf(node)
  if (callee !== undefined && isFunctionConstructor(callee, context)) return true
  const name = identifierName(callee)
  // Only a name the file declares is followed: most calls are not to a constructor.
  if (name !== undefined && context.bindings.has(name)) {
    if (mayHold(callee, context.bindings, (value) => isFunctionConstructor(value, context))) {
      return true
    }
  }
  if (callee?.type !== 'MemberExpression') return false
  const method = calleeName(node)
  if (method === 'constructor') return mayHold(first, context.bindings, isStringLike)
  const reflect = identifierName(unwrap(nodeField(callee, 'object'))) === 'Reflect'
  return (
    reflect &&
    (method === 'construct' || method === 'apply') &&
    isGlobal(first, FUNCTION_CONSTRUCTORS)
  )
}

function isVmModule(node: unknown) {
  const name = constantString(unwrap(node))
  return name !== undefined && VM_MODULES.has(name)
}

/** `require(…)`, `module.require(…)`, `process.getBuiltinModule(…)`, `createRequire(url)(…)`. */
function loadsModule(node: AstNode, context: SiteContext) {
  if (MODULE_LOADERS.has(calleeName(node) ?? '')) return true
  return mayHold(
    sequenceValue(unwrap(nodeField(node, 'callee'))),
    context.bindings,
    (value) => value.type === 'CallExpression' && calleeName(value) === 'createRequire',
  )
}

/** Any import of `node:vm`, whose every runner takes source text. */
function importsVm(node: AstNode, context: SiteContext) {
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
  if (node.type !== 'CallExpression') return false
  return isVmModule(arrayField(node, 'arguments')[0]) && loadsModule(node, context)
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
      mayHold(propertyValue(value, 'type'), context.bindings, (type) =>
        JAVASCRIPT_MIME.test(stringText(type) ?? ''),
      ),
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
