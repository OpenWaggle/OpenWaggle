/**
 * The codemode docs page's example script prints what the page says when the codemode tool the app
 * loads runs it. Codemode is the product feature that runs model-written JavaScript in Pi's
 * QuickJS sandbox; the test registers the tool through the factory every OpenWaggle Pi session gets
 * (`openWagglePiBuiltInExtensions`) and answers the script's nested `read` calls with a stand-in.
 * scripts/__tests__/codemode-docs-example.unit.test.ts checks the example's syntax.
 */
import { readFile } from 'node:fs/promises'
import type {
  ExtensionAPI,
  ExtensionToolContext,
  ToolDefinition,
} from '@earendil-works/pi-coding-agent'
import { fromPartial } from '@total-typescript/shoehorn'
import { describe, expect, it } from 'vitest'
import { openWagglePiBuiltInExtensions } from '../pi-built-in-extensions'

const DOCS_PAGE = 'website/src/content/docs/using-openwaggle/codemode.md'
const SANDBOX_TIMEOUT_MS = 30_000

/** The page's one `js` example. */
async function docsExample() {
  const page = await readFile(DOCS_PAGE, 'utf8')
  const code = /^```js\n([\s\S]*?)^```$/mu.exec(page)?.[1]
  if (code === undefined) throw new Error(`${DOCS_PAGE} has no js example.`)
  return code
}

/** The codemode tool as the built-in codemode extension registers it in a session. */
async function registeredCodemodeTool() {
  const codemode = openWagglePiBuiltInExtensions().find(({ name }) => name === 'codemode')
  if (!codemode) throw new Error('OpenWaggle loads no codemode extension.')
  const registered: ToolDefinition[] = []
  await codemode.factory(
    fromPartial<ExtensionAPI>({
      registerTool: (tool: ToolDefinition) => registered.push(tool),
      // Since Pi 1.9.0 the extension also writes the `codemode` system prompt section.
      on: () => undefined,
      getSettings: () => ({}),
      getAllTools: () => [],
      // Pi 1.10.0: scripts wait for the tools of namespaces that are still connecting.
      getPendingNamespaces: () => [],
      appendEntry: () => undefined,
    }),
  )
  const [tool] = registered
  if (tool?.name !== 'codemode') throw new Error('The codemode extension registered no tool.')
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
    sessionManager: fromPartial({
      getBranch: () => [],
      getSessionId: () => 'docs-example-session',
    }),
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

describe('the codemode docs example', () => {
  it(
    'prints each file with the line number of its throw when the codemode sandbox runs it',
    { timeout: SANDBOX_TIMEOUT_MS },
    async () => {
      const reads: string[] = []
      const tool = await registeredCodemodeTool()
      const result = await tool.execute(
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
