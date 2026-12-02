/**
 * The codemode docs page's example script has the shape the page describes and prints what the
 * page says. Codemode is the product feature that runs model-written JavaScript in Pi's QuickJS
 * sandbox: the test reads the example's syntax, then runs it through the codemode tool the app
 * registers (`createCodemodeExtension`, src/main/adapters/pi/pi-built-in-extensions.ts), with a
 * stand-in `read` tool behind the nested calls.
 */
import { fromPartial } from '@total-typescript/shoehorn'
import { parseSync } from 'vite'
import { beforeAll, describe, expect, it } from 'vitest'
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

// Pi is imported dynamically: the Pi SDK boundary rule confines static imports to
// src/main/adapters/pi/. It loads once, with its own timeout, as a large module graph.
const loadPi = () => import('@earendil-works/pi-coding-agent')
type PiSdk = Awaited<ReturnType<typeof loadPi>>
type ExtensionAPI = Parameters<ReturnType<PiSdk['createCodemodeExtension']>>[0]
type ToolDefinition = Parameters<ExtensionAPI['registerTool']>[0]
type ExtensionToolContext = NonNullable<Parameters<ToolDefinition['execute']>[4]>
const PI_IMPORT_TIMEOUT_MS = 60_000
let pi: PiSdk | undefined

/** The codemode tool exactly as `createCodemodeExtension()` registers it in a session. */
function registeredCodemodeTool() {
  if (!pi) throw new Error('Pi did not load.')
  const registered: ToolDefinition[] = []
  void pi.createCodemodeExtension()(
    fromPartial<ExtensionAPI>({
      registerTool: (tool: ToolDefinition) => registered.push(tool),
      getSettings: () => ({}),
      getAllTools: () => [],
      appendEntry: () => undefined,
    }),
  )
  const [tool] = registered
  if (tool?.name !== 'codemode') {
    throw new Error('The codemode extension registered no codemode tool.')
  }
  return tool
}

/**
 * A session context whose only nested tool is a stand-in `read`: each file holds an import, a throw
 * on line 2 and a return, and names itself in the thrown error.
 */
function contextWithStubRead(reads: string[]) {
  return fromPartial<ExtensionToolContext>({
    tools: [
      fromPartial({
        name: 'read',
        label: 'read',
        description: 'Read a file.',
        parameters: {
          type: 'object',
          properties: { path: { type: 'string' } },
          required: ['path'],
        },
      }),
    ],
    executeTool: async (name: string, args: unknown) => {
      const filePath: unknown =
        typeof args === 'object' && args !== null ? Reflect.get(args, 'path') : undefined
      if (name !== 'read' || typeof filePath !== 'string') throw new Error('read needs { path }.')
      reads.push(filePath)
      return {
        toolCall: {
          type: 'toolCall',
          id: `docs-example/${String(reads.length)}`,
          name,
          arguments: {},
        },
        result: {
          content: [
            { type: 'text', text: `import x from 'y'\nthrow new Error('${filePath}')\nreturn 1\n` },
          ],
          details: undefined,
        },
        isError: false,
      }
    },
    sessionManager: fromPartial({ getBranch: () => [] }),
  })
}

function resultText(result: { readonly content: readonly { readonly type: string }[] }) {
  return result.content
    .map((block) => ('text' in block && typeof block.text === 'string' ? block.text : ''))
    .join('')
}

/** The status of each nested call the script made, from the tool result's details. */
function callStatuses(details: unknown) {
  const calls: unknown =
    typeof details === 'object' && details !== null ? Reflect.get(details, 'calls') : undefined
  const list: readonly unknown[] = Array.isArray(calls) ? calls : []
  return list.map((call) =>
    typeof call === 'object' && call !== null ? Reflect.get(call, 'status') : undefined,
  )
}

const SANDBOX_TIMEOUT_MS = 30_000

describe('the codemode docs example', () => {
  beforeAll(async () => {
    pi = await loadPi()
  }, PI_IMPORT_TIMEOUT_MS)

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

  it(
    'prints each file with the line number of its throw when the codemode sandbox runs it',
    { timeout: SANDBOX_TIMEOUT_MS },
    async () => {
      const reads: string[] = []
      const result = await registeredCodemodeTool().execute(
        'docs-example',
        { code: await docsExample() },
        undefined,
        undefined,
        contextWithStubRead(reads),
      )
      const text = resultText(result)

      expect(text).toMatch(/^Script completed\n/u)
      expect(reads.length).toBeGreaterThan(1)
      expect(callStatuses(result.details)).toEqual(reads.map(() => 'ok'))
      for (const filePath of reads) {
        expect(text).toContain(
          `${filePath}: 1 throw statements\n  2: throw new Error('${filePath}')`,
        )
      }
    },
  )
})
