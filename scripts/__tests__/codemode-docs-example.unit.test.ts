/**
 * The codemode docs page's example script has the shape the page describes. Its output, when the
 * codemode sandbox runs it, is checked where Pi may be imported:
 * src/main/adapters/pi/__tests__/codemode-docs-example.unit.test.ts.
 */
import { parseSync } from 'vite'
import { describe, expect, it } from 'vitest'
import {
  type AstNode,
  arrayField,
  field,
  identifierName,
  isAstNode,
  nodeField,
} from '../support/estree'
import { fencedBlocks } from './published-json-schemas.test-harness'

/** Every call in `root`, outermost first, each with its callee as a dotted name when it has one. */
function calls(root: AstNode) {
  const found: { readonly callee: string | undefined; readonly node: AstNode }[] = []
  const pending: unknown[] = [root]
  while (pending.length > 0) {
    const value = pending.shift()
    if (Array.isArray(value)) {
      const items: readonly unknown[] = value
      pending.push(...items)
      continue
    }
    if (!isAstNode(value)) continue
    if (value.type === 'CallExpression') {
      found.push({ callee: dottedName(nodeField(value, 'callee')), node: value })
    }
    for (const key of Object.keys(value)) {
      if (key !== 'type') pending.push(field(value, key))
    }
  }
  return found
}

/** `a.b.c` for an identifier or a chain of non-computed member reads, else undefined. */
function dottedName(node: AstNode | undefined): string | undefined {
  if (node?.type !== 'MemberExpression') return identifierName(node)
  const object = dottedName(nodeField(node, 'object'))
  const property = identifierName(nodeField(node, 'property'))
  return object === undefined || property === undefined ? undefined : `${object}.${property}`
}

async function docsExample() {
  const [script] = (await fencedBlocks('using-openwaggle/codemode.md')).filter(
    (block) => block.language === 'js',
  )
  if (!script) throw new Error('codemode.md has no js example.')
  return script.code
}

describe('the codemode docs example', () => {
  it('is a script that reads files in parallel and prints a summary per file', async () => {
    const parsed = parseSync('codemode-example.js', await docsExample(), { sourceType: 'module' })
    expect(parsed.errors).toEqual([])
    const found = calls(parsed.program)

    // Promise.all(paths.map((path) => tools.read({ path }))): every read starts at once, each
    // with the one object argument Pi's read tool takes, its `path`.
    const parallel = found.find((call) => call.callee === 'Promise.all')
    const [mapped] = parallel ? arrayField(parallel.node, 'arguments') : []
    const mapCall = isAstNode(mapped) ? calls(mapped)[0] : undefined
    expect(mapCall?.callee).toMatch(/\.map$/u)
    const reads = mapCall ? calls(mapCall.node).filter((call) => call.callee === 'tools.read') : []
    expect(reads).toHaveLength(1)
    const [readArgument] = reads[0] ? arrayField(reads[0].node, 'arguments') : []
    const properties = isAstNode(readArgument) ? arrayField(readArgument, 'properties') : []
    expect(
      properties.map((property) =>
        isAstNode(property) ? identifierName(nodeField(property, 'key')) : undefined,
      ),
    ).toEqual(['path'])

    // More than one file, and one text() line per file, printed from a forEach over the same list.
    const list = mapCall?.callee?.replace(/\.map$/u, '')
    const listDeclaration = parsed.program.body
      .flatMap((statement) => arrayField(statement, 'declarations'))
      .find(
        (declarator) =>
          isAstNode(declarator) && identifierName(nodeField(declarator, 'id')) === list,
      )
    const listValue = isAstNode(listDeclaration) ? nodeField(listDeclaration, 'init') : undefined
    expect(listValue?.type).toBe('ArrayExpression')
    expect(listValue ? arrayField(listValue, 'elements').length : 0).toBeGreaterThan(1)
    const forEach = found.find((call) => call.callee === `${String(list)}.forEach`)
    const printed = forEach ? calls(forEach.node).filter((call) => call.callee === 'text') : []
    expect(printed).toHaveLength(1)
  })
})
