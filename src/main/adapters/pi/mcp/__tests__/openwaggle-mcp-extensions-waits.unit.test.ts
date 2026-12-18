import type {
  ExtensionAPI,
  ExtensionContext,
  ExtensionFactory,
  ExtensionUIContext,
} from '@earendil-works/pi-coding-agent'
import { fromPartial } from '@total-typescript/shoehorn'
import { beforeEach, describe, expect, it, vi } from 'vitest'

interface ConfiguredServer {
  readonly name: string
  readonly config: Record<string, unknown>
}

const mocks = vi.hoisted(() => {
  const servers: ConfiguredServer[] = []
  const loads: unknown[] = []
  /** An answer the test holds back until it releases it. */
  function heldAnswer() {
    let release = () => {}
    const answered = new Promise<void>((resolve) => {
      release = resolve
    })
    return { answered, release }
  }
  // The old sign-ins' keychain read and the login shell, which answer when the test says.
  const held = { signIns: heldAnswer(), shell: heldAnswer() }
  return {
    servers,
    loads,
    held,
    heldAnswer,
    signIns: vi.fn(() => held.signIns.answered),
    shell: vi.fn(() => held.shell.answered),
    // What the start reads once it has waited: whether it has, so far.
    refusal: vi.fn(async () => () => undefined),
  }
})

// Pi's MCP extension, reduced to its prompt-start wait for a server that is still connecting.
vi.mock('@earendil-works/pi-coding-agent', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@earendil-works/pi-coding-agent')>()),
  createMcpExtension: () =>
    ((pi) => {
      pi.on('before_agent_start', (_event, ctx) => {
        ctx.ui.notify('MCP servers are still connecting.', 'info')
      })
    }) satisfies ExtensionFactory,
}))
vi.mock('../openwaggle-mcp-migration', () => ({
  migrateOpenWaggleMcpFilesOnce: async () => undefined,
  migrateOpenWaggleMcpSignInsOnce: mocks.signIns,
}))
vi.mock('../../../../mcp-shell-environment', () => ({
  mcpShellEnvironmentReady: mocks.shell,
  mcpValueEnvironment: () => ({}),
}))
vi.mock('../../pi-provider-catalog', () => ({ getPiAgentDir: () => '/home/user/.pi/agent' }))
vi.mock('../../../mcp/config/mcp-runtime-config', () => ({
  loadMcpRuntimeConfig: async (input: unknown) => {
    mocks.loads.push(input)
    return {
      loaded: { servers: mocks.servers, errors: [] },
      merged: { servers: [], errors: [] },
      transports: new Map(),
      unavailable: new Map(),
    }
  },
}))
// The `/mcp` refusal reads where the MCP files lead when the extension loads; nothing waits here.
vi.mock('../openwaggle-mcp-configuration', () => ({
  openWaggleMcpUpdateRefusal: mocks.refusal,
}))
vi.mock('../openwaggle-mcp-credentials', () => ({
  getOpenWaggleMcpCredentials: () => ({}),
  openWaggleMcpLogPath: () => '/tmp/mcp.log',
}))

const { createOpenWaggleMcpExtensions } = await import('../openwaggle-mcp-extensions')
const { deferredMcpVaultSecret } = await import('../../../mcp/encrypted-mcp-secret-vault-service')

const input = fromPartial<Parameters<typeof createOpenWaggleMcpExtensions>[0]>({
  sessionId: 's1',
  projectPath: '/p',
})
const SETTLED = 'settled'
const WAITING = 'waiting'
/**
 * How long a start that waits for nothing may take: its configuration and tool catalogs are real
 * file reads, which took over 20 ms under a loaded pre-push run. A start that waits hangs on the
 * held answers, so it never settles within any time.
 */
const SETTLE_WITHIN_MS = 5_000

/** Lets every pending callback and timer of this turn run. */
const nextMacrotask = () => new Promise((resolve) => setImmediate(resolve))

function settledWithin(promise: Promise<unknown>, milliseconds: number) {
  return Promise.race([
    promise.then(() => SETTLED),
    new Promise((resolve) => setTimeout(() => resolve(WAITING), milliseconds)),
  ])
}

beforeEach(() => {
  mocks.held.signIns = mocks.heldAnswer()
  mocks.held.shell = mocks.heldAnswer()
  mocks.signIns.mockClear()
  mocks.shell.mockClear()
  mocks.refusal.mockClear()
})

describe("a Run's MCP start", () => {
  it('waits for nothing when no server is turned on', async () => {
    mocks.servers = [{ name: 'off', config: { command: 'x', enabled: false } }]

    await expect(
      settledWithin(createOpenWaggleMcpExtensions(input), SETTLE_WITHIN_MS),
    ).resolves.toBe(SETTLED)
    expect(mocks.signIns).not.toHaveBeenCalled()
    expect(mocks.shell).not.toHaveBeenCalled()
  })

  it("waits for the login shell's environment, not old sign-ins, when a command server is on", async () => {
    mocks.servers = [{ name: 'docs', config: { command: 'docs-mcp' } }]

    const start = createOpenWaggleMcpExtensions(input)
    await vi.waitFor(() => expect(mocks.shell).toHaveBeenCalled())
    await nextMacrotask()

    // Nothing after the wait has run while the shell holds its answer.
    expect(mocks.refusal).not.toHaveBeenCalled()
    mocks.held.shell.release()
    await expect(settledWithin(start, SETTLE_WITHIN_MS)).resolves.toBe(SETTLED)
    // Only a URL server signs in, so only one waits for the old sign-ins' keychain read.
    expect(mocks.signIns).not.toHaveBeenCalled()
  })

  it('waits for old sign-ins when a URL server is on', async () => {
    mocks.servers = [
      { name: 'docs', config: { command: 'docs-mcp' } },
      { name: 'remote', config: { url: 'https://mcp.example.com' } },
    ]

    const start = createOpenWaggleMcpExtensions(input)
    await vi.waitFor(() => expect(mocks.signIns).toHaveBeenCalledWith('/p'))
    expect(mocks.shell).toHaveBeenCalled()
    mocks.held.shell.release()
    await nextMacrotask()

    // The shell answered; the old sign-ins still hold theirs, so nothing after the wait has run.
    expect(mocks.refusal).not.toHaveBeenCalled()
    mocks.held.signIns.release()
    await expect(settledWithin(start, SETTLE_WITHIN_MS)).resolves.toBe(SETTLED)
  })

  it('loads the configuration without reading the keychain: secrets are read on connect', async () => {
    mocks.servers = [{ name: 'off', config: { command: 'x', enabled: false } }]

    await createOpenWaggleMcpExtensions(input)

    expect(mocks.loads.at(-1)).toMatchObject({ resolveSecret: deferredMcpVaultSecret })
  })
})

describe("a Run's MCP extension", () => {
  it('does not notify that MCP servers are still connecting', async () => {
    mocks.servers = [{ name: 'off', config: { command: 'x', enabled: false } }]
    const extensions = await createOpenWaggleMcpExtensions(input)
    const mcp = extensions.find((extension) => typeof extension !== 'function')
    const handlers: ((event: unknown, ctx: ExtensionContext) => unknown)[] = []
    const notify = vi.fn<ExtensionUIContext['notify']>()

    if (typeof mcp === 'function' || !mcp) throw new Error('No MCP extension')
    await mcp.factory(
      fromPartial<ExtensionAPI>({
        on: (event: string, handler: (event: unknown, ctx: ExtensionContext) => unknown) => {
          if (event === 'before_agent_start') handlers.push(handler)
          return () => undefined
        },
      }),
    )
    const ctx = fromPartial<ExtensionContext>({ ui: fromPartial<ExtensionUIContext>({ notify }) })
    for (const handler of handlers) await handler({}, ctx)

    // Pi's wait for direct servers and OpenWaggle's for servers with unknown App tools (C2).
    expect(handlers).toHaveLength(2)
    expect(notify).not.toHaveBeenCalled()
  })
})
