/**
 * Page functions given as text, for the code-from-strings rule (scripts/standards/code-from-strings.ts):
 * a page driver's `evaluate('…')` and its kin, and CDP methods that take source text.
 *
 * A page method's argument is text when it may hold a string, a template or a concatenation, an
 * object with `content` (`addInitScript({ content })`), or a value named as source text (see
 * `namedAsSource`). A typed function passes: an arrow, a function expression, or a name the file
 * declares as a function. `evaluate`, `evaluateHandle` and `addInitScript` count only on a
 * page-like receiver (a page, frame, window, app, handle, locator, element, worker, context,
 * browser, tab, view, target, inspector or driver, by name), since other libraries have an
 * `evaluate` too (`jsonata(x).evaluate(input)`); the driver-only names count on any receiver.
 */
import { type AstNode, constantString, identifierName, nodeField } from '../support/estree'
import {
  argumentsOf,
  calleeName,
  candidates,
  isStringLike,
  mayHold,
  propertyName,
  propertyValue,
  type SiteContext,
  stringText,
  unwrap,
} from './code-from-strings-syntax'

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
/** Method names other libraries share, which count only on a page-like receiver. */
const SHARED_METHODS = new Set(['evaluate', 'evaluateHandle', 'addInitScript'])
const PAGE_LIKE_RECEIVER =
  /(?:page|frame|window|app|handle|locator|element|worker|context|browser|tab|view|target|inspector|driver)s?$/iu
/** CDP methods whose parameters hold source text, whatever builds it. */
const CDP_SOURCE_METHODS = new Set([
  'Runtime.evaluate',
  'Runtime.compileScript',
  'Page.addScriptToEvaluateOnNewDocument',
  'Debugger.evaluateOnCallFrame',
])
const CALL_FUNCTION_ON = 'Runtime.callFunctionOn'
/** The method names of those, to skip the other calls cheaply. */
const CDP_METHOD_NAMES = new Set(
  [...CDP_SOURCE_METHODS, CALL_FUNCTION_ON].map((method) => method.split('.')[1]),
)
/** `cdp.send(method, params)`, Electron's `sendCommand`, node:inspector's `Session.post`. */
const CDP_SENDERS = new Set(['send', 'sendCommand', 'post'])
const FUNCTION_NODES = new Set([
  'FunctionDeclaration',
  'TSDeclareFunction',
  'FunctionExpression',
  'ArrowFunctionExpression',
])
/** Source written in the code, not only a typed function's serialization (`${fn}`, `String(fn)`). */
const WRITTEN_SOURCE = /[^\s(){};]/u

/**
 * A value named as source text: a SCREAMING_CASE constant (`IPC_LOG_INSTALL`), or a name ending
 * in Expression, Script, Source or Code (`snapshotExpression()`, `input.expression`). This is the
 * rule's one naming heuristic: a name declared in the file as a function is never read by it, but
 * an imported function named like source text (`readStatusCode` from another module) is flagged.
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

/** The name a receiver goes by: `page`, `context.page`, `app.firstWindow()`, `await getPage()`. */
function receiverName(receiver: AstNode | undefined): string | undefined {
  const value = unwrap(receiver)
  if (value?.type === 'AwaitExpression') return receiverName(nodeField(value, 'argument'))
  if (value?.type === 'CallExpression') return calleeName(value)
  return identifierName(value) ?? propertyName(value)
}

/** A driver-only method on any receiver, or a shared one on a page-like receiver. */
function isPageMethodCall(callee: AstNode, method: string) {
  if (!SHARED_METHODS.has(method)) return true
  return PAGE_LIKE_RECEIVER.test(receiverName(nodeField(callee, 'object')) ?? '')
}

/** `page.evaluate('…')`, `page.evaluate(SNAPSHOT_EXPRESSION)`, `addInitScript({ content })`. */
export function evaluatesPageString(node: AstNode, context: SiteContext) {
  if (node.type !== 'CallExpression') return false
  const callee = unwrap(nodeField(node, 'callee'))
  const method = calleeName(node) ?? ''
  const index = PAGE_FUNCTION_ARGUMENT.get(method)
  if (callee?.type !== 'MemberExpression' || index === undefined) return false
  if (!isPageMethodCall(callee, method)) return false
  const values = candidates(argumentsOf(node)[index], context.bindings)
  const typed = values.some((value) => FUNCTION_NODES.has(value.type))
  return values.some(
    (value) =>
      isStringLike(value) ||
      (!typed && namedAsSource(value)) ||
      propertyValue(value, 'content') !== undefined,
  )
}

/** `Runtime.callFunctionOn` parameters whose function is written as text. */
function writesFunctionDeclaration(parameters: AstNode | undefined, context: SiteContext) {
  return mayHold(parameters, context.bindings, (value) =>
    mayHold(propertyValue(value, 'functionDeclaration'), context.bindings, isWrittenSource),
  )
}

function runsCdpMethod(
  method: string | undefined,
  parameters: AstNode | undefined,
  context: SiteContext,
) {
  if (method !== undefined && CDP_SOURCE_METHODS.has(method)) return true
  return method === CALL_FUNCTION_ON && writesFunctionDeclaration(parameters, context)
}

/** `client.Runtime.evaluate(…)` (chrome-remote-interface) or a destructured `Runtime.evaluate(…)`. */
function domainMethod(node: AstNode) {
  const callee = unwrap(nodeField(node, 'callee'))
  if (callee?.type !== 'MemberExpression') return undefined
  const method = propertyName(callee)
  if (method === undefined || !CDP_METHOD_NAMES.has(method)) return undefined
  const object = unwrap(nodeField(callee, 'object'))
  const domain = identifierName(object) ?? propertyName(object)
  return domain === undefined ? undefined : `${domain}.${method}`
}

/**
 * CDP source text: `send('Runtime.evaluate', …)`, `session.post('Runtime.evaluate', …)`,
 * `client.Runtime.evaluate(…)`, or `Runtime.callFunctionOn` with a function written as text.
 */
export function sendsCdpSource(node: AstNode, context: SiteContext) {
  if (node.type !== 'CallExpression') return false
  if (CDP_SENDERS.has(calleeName(node) ?? '')) {
    const [method, parameters] = argumentsOf(node)
    return runsCdpMethod(constantString(method), parameters, context)
  }
  const method = domainMethod(node)
  return method !== undefined && runsCdpMethod(method, argumentsOf(node)[0], context)
}
