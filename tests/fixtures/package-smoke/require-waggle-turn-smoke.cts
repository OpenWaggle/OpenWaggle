// Runs settled Waggle turns of pi-waggle's default extension from its CommonJS build. pi-ai, which
// judges a turn's error, is ESM-only: the CommonJS build must still load it, so a transient error
// continues the collaboration and a rejected sign-in stops it. A `.cts` file is a CommonJS module
// that loads the package with `require()`, through its `require` condition. Its only TypeScript is
// erasable types, so plain Node runs it (`waggle-turn:cjs`): it strips the types and loads pi-ai
// from the CommonJS build through Node's own `require(esm)`, with no loader in between. tsx on
// Node 22 fails a `.cts` entry's relative requires, so it does not run this file.
import type { ExtensionAPI, ExtensionCommandContext } from '@earendil-works/pi-coding-agent'

const assert: typeof import('node:assert/strict') = require('node:assert/strict')
const {
  default: defaultPiWaggleExtension,
}: typeof import('@openwaggle/pi-waggle/extension') = require('@openwaggle/pi-waggle/extension')

type Context = ExtensionCommandContext
type Model = NonNullable<Context['model']>
type NoticeLevel = Parameters<Context['ui']['notify']>[1]

interface Notice {
  readonly message: string
  readonly level: NoticeLevel
}

/** A command or event handler as the harness calls it: with an event or arguments, and a context. */
type Handler = (input: unknown, ctx: Context) => unknown

/**
 * A Pi object with only the members the default extension uses in these turns, checked against
 * Pi's own types; the members it leaves out are never read. Pi's types describe the whole object,
 * so this is the one place the harness says it is complete.
 */
function implemented<TValue>(members: Partial<TValue>) {
  return members as TValue
}

function isHandler(value: unknown): value is Handler {
  return typeof value === 'function'
}

function modelFor(reference: string) {
  const [provider = '', id = ''] = reference.split('/')
  return implemented<Model>({ provider, id })
}

function createPi() {
  const commands = new Map<string, unknown>()
  const handlers = new Map<string, unknown>()
  const sentUserMessages: unknown[] = []
  const notices: Notice[] = []
  const pi = implemented<ExtensionAPI>({
    appendEntry() {},
    getFlag() {
      return undefined
    },
    on(name: string, handler: unknown) {
      handlers.set(name, handler)
      return () => {}
    },
    registerCommand(name, options) {
      commands.set(name, options.handler)
    },
    registerTool() {},
    registerMessageRenderer() {},
    sendMessage() {},
    sendUserMessage(message) {
      sentUserMessages.push(message)
    },
    async setModel() {
      return true
    },
  })
  const ctx = implemented<Context>({
    cwd: process.cwd(),
    hasUI: true,
    isIdle: () => true,
    model: modelFor('openai/gpt-5.5'),
    modelRegistry: implemented<Context['modelRegistry']>({
      find: (provider, id) => implemented<Model>({ provider, id }),
    }),
    sessionManager: implemented<Context['sessionManager']>({ getBranch: () => [] }),
    ui: implemented<Context['ui']>({
      notify(message, level) {
        notices.push({ message, level })
      },
      setStatus() {},
      setWorkingMessage() {},
    }),
    waitForIdle: async () => undefined,
  })
  return { pi, ctx, commands, handlers, sentUserMessages, notices }
}

const tick = () => new Promise((resolve) => setTimeout(resolve, 0))

function registered(map: ReadonlyMap<string, unknown>, name: string) {
  const handler = map.get(name)
  assert.ok(isHandler(handler), `the default extension registers ${name}`)
  return handler
}

async function startedWaggle() {
  const harness = createPi()
  defaultPiWaggleExtension(harness.pi)
  await registered(harness.commands, 'waggle')('code-review Review this migration', harness.ctx)
  const settle = async (messages: readonly object[]) => {
    await registered(harness.handlers, 'agent_end')({ type: 'agent_end', messages }, harness.ctx)
    await registered(harness.handlers, 'agent_settled')({ type: 'agent_settled' }, harness.ctx)
    await tick()
  }
  return { harness, settle }
}

async function transientErrorContinues() {
  const { harness, settle } = await startedWaggle()

  await settle([
    {
      role: 'assistant',
      content: [],
      stopReason: 'error',
      errorMessage: '503 Service Unavailable',
    },
  ])
  await settle([{ role: 'assistant', content: [{ type: 'text', text: 'Reviewed.' }] }])

  assert.deepEqual(harness.sentUserMessages, [
    'Review this migration',
    'Continue Waggle turn 2 as Reviewer.',
    'Continue Waggle turn 3 as Architect.',
  ])
}

async function rejectedSignInStops() {
  const { harness, settle } = await startedWaggle()

  await settle([
    {
      role: 'assistant',
      content: [],
      stopReason: 'error',
      errorMessage: '401 Unauthorized: Incorrect API key provided',
    },
  ])

  assert.deepEqual(harness.sentUserMessages, ['Review this migration'])
  assert.ok(
    harness.notices.some(
      ({ message, level }) => level === 'warning' && message.startsWith('Waggle stopped because'),
    ),
    'a rejected sign-in stops the collaboration',
  )
}

/** The extension came from the CommonJS build, through `require`. */
function loadedCommonJsBuild() {
  assert.ok(
    Object.keys(require.cache).some((file) => /[\\/]dist-cjs[\\/]extension\.js$/u.test(file)),
    'pi-waggle/extension loads from its CommonJS build',
  )
}

async function main() {
  loadedCommonJsBuild()
  await transientErrorContinues()
  await rejectedSignInStops()
  console.log('cjs settled Waggle turn smoke passed')
}

main().catch((error: unknown) => {
  console.error(error)
  process.exitCode = 1
})
