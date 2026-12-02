/**
 * A script's hand-written "am I the script being run?" check against `process.argv[1]`, for the
 * code-from-strings rule (scripts/standards/code-from-strings.ts).
 */
import {
  arrayField,
  type AstNode,
  field,
  identifierName,
  isAstNode,
  nodeField,
} from '../support/estree'
import { unwrap } from './code-from-strings-syntax'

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
export function readsScriptPath(node: AstNode) {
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
