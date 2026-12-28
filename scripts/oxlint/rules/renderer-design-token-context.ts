import type { ESTree } from '@oxlint/plugins'

const MIN_CLASS_LIST_TOKENS = 2
const CLASS_HELPER_NAMES = new Set(['cn', 'clsx', 'classNames', 'cva', 'twMerge'])
const CLASS_IDENTIFIER_PATTERN =
  /(?:^|_)(?:class|classes|className|classNames)$|(?:Class|Classes|ClassName|ClassNames)$/u
const TRANSPARENT_TS_WRAPPERS = new Set([
  'TSAsExpression',
  'TSSatisfiesExpression',
  'TSNonNullExpression',
])
const IMPORT_EXPORT_NODES = new Set([
  'ImportDeclaration',
  'ExportNamedDeclaration',
  'ExportAllDeclaration',
  'ImportExpression',
])
const TAILWIND_COMPANION_PATTERN =
  /^(?:flex|inline-flex|grid|inline-grid|block|inline-block|hidden|relative|absolute|fixed|sticky|truncate|shrink-0|grow|min-w-0|min-h-0|flex-1|border|shadow(?:-[a-z0-9-]+)?|rounded(?:-[a-z0-9-]+)?|(?:items|justify|self|place-items|gap|p|px|py|pt|pr|pb|pl|m|mx|my|mt|mr|mb|ml|w|h|size|min-w|max-w|min-h|max-h|font|leading|tracking|opacity|z|overflow|cursor|transition|duration|ring|outline|divide|space-[xy]|inset(?:-[xy])?)-[a-z0-9.[\]()/-]+)$/u
const TAILWIND_CLASS_TOKEN_PATTERN = /^[a-z0-9_:@[\]()/.,!-]+$/u

function isClassAttributeName(node: ESTree.JSXAttribute) {
  if (node.name.type !== 'JSXIdentifier') return false
  const { name } = node.name
  return name === 'className' || name === 'class' || name.endsWith('ClassName')
}

function calleeName(callee: ESTree.Expression | ESTree.Super) {
  if (callee.type === 'Identifier') return callee.name
  if (
    callee.type === 'MemberExpression' &&
    !callee.computed &&
    callee.property.type === 'Identifier'
  ) {
    return callee.property.name
  }
  return null
}

function isClassHelperCall(node: ESTree.CallExpression) {
  const name = calleeName(node.callee)
  return name !== null && CLASS_HELPER_NAMES.has(name)
}

function isStyleAssignment(node: ESTree.AssignmentExpression) {
  return (
    node.left.type === 'MemberExpression' &&
    node.left.object.type === 'MemberExpression' &&
    !node.left.object.computed &&
    node.left.object.property.type === 'Identifier' &&
    node.left.object.property.name === 'style'
  )
}

type PropertyNode = Extract<ESTree.Node, { type: 'Property' }>

function propertyKeyName(property: PropertyNode) {
  if (property.computed) return null
  if (property.key.type === 'Identifier') return property.key.name
  if (property.key.type === 'Literal' && typeof property.key.value === 'string') {
    return property.key.value
  }
  return null
}

function isObjectKeyInClassHelper(property: PropertyNode) {
  const obj = property.parent
  if (obj.type !== 'ObjectExpression') return false
  const holder = obj.parent
  if (holder.type === 'CallExpression') return isClassHelperCall(holder)
  if (holder.type === 'ArrayExpression' && holder.parent.type === 'CallExpression') {
    return isClassHelperCall(holder.parent)
  }
  return false
}

function classifyExpressionStep(current: ESTree.Node, parent: ESTree.Node) {
  if (parent.type.startsWith('TS') && !TRANSPARENT_TS_WRAPPERS.has(parent.type)) {
    return 'non-class' as const
  }
  if (IMPORT_EXPORT_NODES.has(parent.type)) return 'non-class' as const
  if (parent.type === 'JSXAttribute') {
    return isClassAttributeName(parent) ? ('class' as const) : ('non-class' as const)
  }
  if (parent.type === 'ConditionalExpression' && parent.test === current) {
    return 'non-class' as const
  }
  if (parent.type === 'LogicalExpression' && parent.operator === '&&' && parent.left === current) {
    return 'non-class' as const
  }
  if (parent.type === 'BinaryExpression') {
    return parent.operator === '+' ? ('continue' as const) : ('non-class' as const)
  }
  if (parent.type === 'AssignmentExpression' && isStyleAssignment(parent)) {
    return 'non-class' as const
  }
  return 'continue' as const
}

function isClassPassthroughCall(node: ESTree.CallExpression) {
  return (
    node.callee.type === 'MemberExpression' &&
    !node.callee.computed &&
    node.callee.property.type === 'Identifier' &&
    node.callee.property.name === 'concat'
  )
}

function classifyCallOrPropertyStep(current: ESTree.Node, parent: ESTree.Node) {
  if (parent.type === 'CallExpression') {
    if (parent.callee === current || isClassPassthroughCall(parent)) return 'continue' as const
    return isClassHelperCall(parent) ? ('class' as const) : ('non-class' as const)
  }
  if (parent.type === 'Property') {
    if (parent.key === current) {
      return isObjectKeyInClassHelper(parent) ? ('class' as const) : ('non-class' as const)
    }
    const key = propertyKeyName(parent)
    return key !== null && CLASS_IDENTIFIER_PATTERN.test(key)
      ? ('class' as const)
      : ('continue' as const)
  }
  return 'continue' as const
}

function classifyDeclarationStep(current: ESTree.Node, parent: ESTree.Node) {
  if (parent.type === 'VariableDeclarator' && parent.init === current) {
    return parent.id.type === 'Identifier' && CLASS_IDENTIFIER_PATTERN.test(parent.id.name)
      ? ('class' as const)
      : ('neutral' as const)
  }
  if (parent.type === 'AssignmentPattern' && parent.right === current) {
    return parent.left.type === 'Identifier' && CLASS_IDENTIFIER_PATTERN.test(parent.left.name)
      ? ('class' as const)
      : ('neutral' as const)
  }
  if (parent.type === 'FunctionDeclaration') {
    return parent.id !== null && CLASS_IDENTIFIER_PATTERN.test(parent.id.name)
      ? ('class' as const)
      : ('neutral' as const)
  }
  return 'continue' as const
}

export function classifyStringContext(node: ESTree.Node) {
  let current = node
  while (current.parent !== null) {
    const { parent } = current
    const exprVerdict = classifyExpressionStep(current, parent)
    if (exprVerdict !== 'continue') return exprVerdict
    const callOrPropVerdict = classifyCallOrPropertyStep(current, parent)
    if (callOrPropVerdict !== 'continue') return callOrPropVerdict
    const declVerdict = classifyDeclarationStep(current, parent)
    if (declVerdict !== 'continue') return declVerdict
    current = parent
  }
  return 'neutral' as const
}

export function looksLikeTailwindClassList(
  candidates: readonly string[],
  stripVariants: (candidate: string) => string,
) {
  if (candidates.length < MIN_CLASS_LIST_TOKENS) return false
  let hasCompanion = false
  for (const candidate of candidates) {
    if (!TAILWIND_CLASS_TOKEN_PATTERN.test(candidate)) return false
    if (TAILWIND_COMPANION_PATTERN.test(stripVariants(candidate))) {
      hasCompanion = true
    }
  }
  return hasCompanion
}

export function extractClassCandidates(node: ESTree.Node, value: string) {
  const rawTokens = value.split(/\s+/u).filter((token) => token.length > 0)
  if (node.type !== 'TemplateElement' || node.parent.type !== 'TemplateLiteral') {
    return rawTokens
  }
  const index = node.parent.quasis.indexOf(node)
  const dropLeading = index > 0 && !/^\s/u.test(value)
  const dropTrailing = !node.tail && !/\s$/u.test(value)
  const start = dropLeading ? 1 : 0
  const end = dropTrailing ? rawTokens.length - 1 : rawTokens.length
  return end > start ? rawTokens.slice(start, end) : []
}
