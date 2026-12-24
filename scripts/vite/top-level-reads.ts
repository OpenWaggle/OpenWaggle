/**
 * Which of a module's imported names its top level reads while the module evaluates: outside every
 * function body, so before anything can call it. A class's static fields and blocks run with the
 * class; its methods and instance fields do not. A function or arrow called where it is written
 * (`(() => ...)()`) runs with the top level, so its body counts, and so do the constructor and
 * instance fields of a class `new`ed where it is written (`new class{...}`). A name a top-level block, loop,
 * `catch` or such a function declares again is that local, not the import. A name the top level
 * calls or `new`s is also listed as called, so the caller can tell calling a function from passing
 * it on. The body of any other called function, imported or local, is not walked.
 */

interface SyntaxNode {
  readonly type: string
}

/** A property of an ESTree node, by name: the walk reads every node type the same way. */
function field(node: SyntaxNode, key: string) {
  const value: unknown = Reflect.get(node, key)
  return value
}

function isNode(value: unknown): value is SyntaxNode {
  return (
    typeof value === 'object' && value !== null && typeof Reflect.get(value, 'type') === 'string'
  )
}

function children(value: unknown): SyntaxNode[] {
  if (Array.isArray(value)) return value.flatMap(children)
  return isNode(value) ? [value] : []
}

const DEFERRED = new Set(['FunctionDeclaration', 'FunctionExpression', 'ArrowFunctionExpression'])
/** Statements that bind no name the module's code reads at evaluation. */
const SKIPPED = new Set([
  'ImportDeclaration',
  'ExportAllDeclaration',
  'MetaProperty',
  'BreakStatement',
  'ContinueStatement',
])

/** The names a binding pattern declares, and the expressions inside it that run (defaults, keys). */
function patternParts(pattern: unknown): { names: string[]; expressions: SyntaxNode[] } {
  if (!isNode(pattern)) return { names: [], expressions: [] }
  if (pattern.type === 'Identifier') {
    return { names: [String(field(pattern, 'name'))], expressions: [] }
  }
  if (pattern.type === 'AssignmentPattern') {
    const left = patternParts(field(pattern, 'left'))
    return {
      names: left.names,
      expressions: [...left.expressions, ...children(field(pattern, 'right'))],
    }
  }
  const parts = [
    ...children(field(pattern, 'elements')),
    ...children(field(pattern, 'properties')),
    ...children(field(pattern, 'argument')),
  ].map((part) =>
    part.type === 'Property'
      ? {
          names: patternParts(field(part, 'value')).names,
          expressions: [
            ...patternParts(field(part, 'value')).expressions,
            ...(field(part, 'computed') === true ? children(field(part, 'key')) : []),
          ],
        }
      : patternParts(part),
  )
  return {
    names: parts.flatMap((part) => part.names),
    expressions: parts.flatMap((part) => part.expressions),
  }
}

/** The names a block's own statements declare with `let`, `const`, `class` or `function`. */
function blockDeclarations(statements: readonly SyntaxNode[]) {
  return statements.flatMap((statement) => {
    if (statement.type === 'VariableDeclaration' && field(statement, 'kind') !== 'var') {
      return children(field(statement, 'declarations')).flatMap(
        (item) => patternParts(field(item, 'id')).names,
      )
    }
    const id = field(statement, 'id')
    if (
      (statement.type === 'ClassDeclaration' || statement.type === 'FunctionDeclaration') &&
      isNode(id)
    ) {
      return [String(field(id, 'name'))]
    }
    return []
  })
}

type Visit = (node: SyntaxNode, shadowed: ReadonlySet<string>, called: boolean) => void

interface RunningPart {
  readonly node: SyntaxNode
  readonly shadowed: ReadonlySet<string>
  /** The part is the name a call or `new` calls, not only a value it reads. */
  readonly called?: boolean
}

function withNames(shadowed: ReadonlySet<string>, names: readonly string[]) {
  return names.length === 0 ? shadowed : new Set([...shadowed, ...names])
}

function parts(node: SyntaxNode, keys: readonly string[], shadowed: ReadonlySet<string>) {
  return keys
    .flatMap((key) => children(field(node, key)))
    .map((child) => ({ node: child, shadowed }))
}

function loopHeadNames(node: SyntaxNode) {
  const head = isNode(field(node, 'init')) ? field(node, 'init') : field(node, 'left')
  return isNode(head) && head.type === 'VariableDeclaration' && field(head, 'kind') !== 'var'
    ? children(field(head, 'declarations')).flatMap((item) => patternParts(field(item, 'id')).names)
    : []
}

type PartsRule = (node: SyntaxNode, shadowed: ReadonlySet<string>) => RunningPart[]

/** The names `var` declares anywhere in `node`, outside the functions inside it. */
function varNames(node: SyntaxNode): string[] {
  if (DEFERRED.has(node.type)) return []
  const own =
    node.type === 'VariableDeclaration' && field(node, 'kind') === 'var'
      ? children(field(node, 'declarations')).flatMap(
          (item) => patternParts(field(item, 'id')).names,
        )
      : []
  return [
    ...own,
    ...Object.keys(node)
      .flatMap((key) => children(field(node, key)))
      .flatMap(varNames),
  ]
}

function unwrapped(node: unknown): unknown {
  return isNode(node) && node.type === 'ParenthesizedExpression'
    ? unwrapped(field(node, 'expression'))
    : node
}

/** The names a called function binds inside itself: its own name, its parameters, its locals. */
function functionScopeNames(callee: SyntaxNode, parameters: readonly string[]) {
  const id = field(callee, 'id')
  const body = field(callee, 'body')
  return [
    ...(isNode(id) ? [String(field(id, 'name'))] : []),
    ...parameters,
    ...(isNode(body) ? varNames(body) : []),
    ...(isNode(body) && body.type === 'BlockStatement'
      ? blockDeclarations(children(field(body, 'body')))
      : []),
  ]
}

/** What a call calls: a name is marked `called`, any other expression is walked as usual. */
function calleeParts(callee: unknown, shadowed: ReadonlySet<string>) {
  const inner = unwrapped(callee)
  const named = isNode(inner) && inner.type === 'Identifier'
  return (named ? [inner] : children(callee)).map((node) => ({ node, shadowed, called: named }))
}

/** The parameter defaults and body of a function that runs now, in its own scope. */
function runningFunctionParts(fn: SyntaxNode, shadowed: ReadonlySet<string>) {
  const parameters = children(field(fn, 'params')).map(patternParts)
  const inner = withNames(
    shadowed,
    functionScopeNames(
      fn,
      parameters.flatMap((parameter) => parameter.names),
    ),
  )
  return [
    ...parameters.flatMap((parameter) => parameter.expressions),
    ...children(field(fn, 'body')),
  ].map((part) => ({ node: part, shadowed: inner }))
}

/**
 * What `new` of a class written in place runs besides the class itself (its `extends`, keys and
 * static parts): the constructor and the instance field initialisers, in the class's own scope.
 */
function constructedClassParts(callee: SyntaxNode, shadowed: ReadonlySet<string>) {
  const id = field(callee, 'id')
  const inner = withNames(shadowed, isNode(id) ? [String(field(id, 'name'))] : [])
  const body = field(callee, 'body')
  const members = isNode(body) ? children(field(body, 'body')) : []
  return members.flatMap((member) => {
    const value = field(member, 'value')
    if (!isNode(value) || field(member, 'static') === true) return []
    if (member.type === 'PropertyDefinition') return [{ node: value, shadowed: inner }]
    return field(member, 'kind') === 'constructor' ? runningFunctionParts(value, inner) : []
  })
}

/**
 * A call's parts. A function or arrow called where it is written runs its body now, as part of
 * the top level; a generator's body does not run until it is iterated. `new` of a class written
 * in place runs its constructor and instance field initialisers now.
 */
const call: PartsRule = (node, shadowed) => {
  const callee = unwrapped(field(node, 'callee'))
  const argumentParts = parts(node, ['arguments'], shadowed)
  if (isNode(callee) && callee.type === 'ClassExpression' && node.type === 'NewExpression') {
    return [
      { node: callee, shadowed },
      ...argumentParts,
      ...constructedClassParts(callee, shadowed),
    ]
  }
  if (!isNode(callee) || !DEFERRED.has(callee.type) || field(callee, 'generator') === true) {
    return [...calleeParts(field(node, 'callee'), shadowed), ...argumentParts]
  }
  return [...argumentParts, ...runningFunctionParts(callee, shadowed)]
}

const keyed = (node: SyntaxNode) =>
  field(node, 'computed') === true ? ['key', 'value'] : ['value']
const block: PartsRule = (node, shadowed) =>
  parts(node, ['body'], withNames(shadowed, blockDeclarations(children(field(node, 'body')))))
const loop: PartsRule = (node, shadowed) =>
  parts(
    node,
    ['init', 'left', 'test', 'update', 'right', 'body'],
    withNames(shadowed, loopHeadNames(node)),
  )

/** The node types whose parts do not all run, or that hide an import's name inside them. */
const PARTS_RULES: Readonly<Record<string, PartsRule>> = {
  MemberExpression: (node, shadowed) =>
    parts(node, field(node, 'computed') === true ? ['object', 'property'] : ['object'], shadowed),
  Property: (node, shadowed) => parts(node, keyed(node), shadowed),
  MethodDefinition: (node, shadowed) => parts(node, keyed(node), shadowed),
  PropertyDefinition: (node, shadowed) =>
    parts(
      node,
      [
        ...(field(node, 'computed') === true ? ['key'] : []),
        ...(field(node, 'static') === true ? ['value'] : []),
      ],
      shadowed,
    ),
  LabeledStatement: (node, shadowed) => parts(node, ['body'], shadowed),
  VariableDeclarator: (node, shadowed) => [
    ...patternParts(field(node, 'id')).expressions.map((part) => ({ node: part, shadowed })),
    ...parts(node, ['init'], shadowed),
  ],
  ExportNamedDeclaration: (node, shadowed) =>
    field(node, 'source') === null ? parts(node, ['declaration'], shadowed) : [],
  ExportSpecifier: () => [],
  BlockStatement: block,
  StaticBlock: block,
  // The discriminant runs outside the cases' scope, so a case's `let` does not hide it.
  SwitchStatement: (node, shadowed) => [
    ...parts(node, ['discriminant'], shadowed),
    ...parts(
      node,
      ['cases'],
      withNames(
        shadowed,
        blockDeclarations(
          children(field(node, 'cases')).flatMap((item) => children(field(item, 'consequent'))),
        ),
      ),
    ),
  ],
  CatchClause: (node, shadowed) =>
    parts(node, ['body'], withNames(shadowed, patternParts(field(node, 'param')).names)),
  ForStatement: loop,
  ForInStatement: loop,
  ForOfStatement: loop,
  // A class expression's own name is the class inside it, not a read of an import.
  ClassExpression: (node, shadowed) => {
    const id = field(node, 'id')
    return parts(
      node,
      ['superClass', 'body'],
      withNames(shadowed, isNode(id) ? [String(field(id, 'name'))] : []),
    )
  },
  CallExpression: call,
  NewExpression: call,
  TaggedTemplateExpression: (node, shadowed) => [
    ...calleeParts(field(node, 'tag'), shadowed),
    ...parts(node, ['quasi'], shadowed),
  ],
}

/** The parts of `node` that run when it does, with the names that hide an import inside them. */
const everyPart: PartsRule = (node, shadowed) => parts(node, Object.keys(node), shadowed)

function runningParts(node: SyntaxNode, shadowed: ReadonlySet<string>) {
  return (PARTS_RULES[node.type] ?? everyPart)(node, shadowed)
}

/**
 * The names in `imported` that the program's top level reads when it evaluates (`read`), and of
 * those, the ones it calls or `new`s by name (`called`).
 */
export function topLevelReads(program: { readonly type: string }, imported: ReadonlySet<string>) {
  const read = new Set<string>()
  const called = new Set<string>()
  const visit: Visit = (node, shadowed, isCallee) => {
    if (DEFERRED.has(node.type) || SKIPPED.has(node.type)) return
    if (node.type === 'Identifier') {
      const name = String(field(node, 'name'))
      if (!imported.has(name) || shadowed.has(name)) return
      read.add(name)
      if (isCallee) called.add(name)
      return
    }
    for (const part of runningParts(node, shadowed)) {
      visit(part.node, part.shadowed, part.called === true)
    }
  }
  if (isNode(program)) visit(program, new Set(), false)
  return { read, called }
}
