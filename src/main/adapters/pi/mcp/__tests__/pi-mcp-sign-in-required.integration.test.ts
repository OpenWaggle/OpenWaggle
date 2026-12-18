import { mkdtempSync, rmSync } from 'node:fs'
import { createServer, type Server } from 'node:http'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fauxAssistantMessage, fauxProvider, InMemoryCredentialStore } from '@earendil-works/pi-ai'
import {
  createAgentSession,
  createCodemodeExtension,
  createMcpExtension,
  DefaultResourceLoader,
  type ExtensionUIContext,
  ModelRuntime,
  SessionManager,
  SettingsManager,
} from '@earendil-works/pi-coding-agent'
import { fromPartial } from '@total-typescript/shoehorn'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { McpSessionConnectionPool } from '../../../mcp/pool/mcp-session-connection-pool'
import { OpenWaggleMcpCredentialStore } from '../openwaggle-mcp-credential-store'
import { openWaggleMcpTransport } from '../openwaggle-mcp-transport'

const SESSION_ID = 'sign-in-session'
const cleanups: (() => Promise<void> | void)[] = []
let root: string

beforeEach(() => {
  root = mkdtempSync(path.join(tmpdir(), 'ow-mcp-sign-in-'))
})

afterEach(async () => {
  while (cleanups.length > 0) await cleanups.pop()?.()
  rmSync(root, { recursive: true, force: true })
})

/**
 * An MCP server behind OAuth that nobody signed in to: every MCP request gets 401 with the
 * resource metadata challenge, and its discovery documents are served.
 */
async function serverNeedingSignIn() {
  let origin = ''
  const requests: string[] = []
  const json = (body: unknown) => JSON.stringify(body)
  const server: Server = createServer((request, response) => {
    const url = request.url ?? ''
    requests.push(`${request.method ?? ''} ${url}`)
    if (url.startsWith('/.well-known/oauth-protected-resource')) {
      response
        .writeHead(200, { 'Content-Type': 'application/json' })
        .end(json({ resource: `${origin}/mcp`, authorization_servers: [origin] }))
      return
    }
    if (url.startsWith('/.well-known/oauth-authorization-server')) {
      response.writeHead(200, { 'Content-Type': 'application/json' }).end(
        json({
          issuer: origin,
          authorization_endpoint: `${origin}/authorize`,
          token_endpoint: `${origin}/token`,
          response_types_supported: ['code'],
          code_challenge_methods_supported: ['S256'],
        }),
      )
      return
    }
    response
      .writeHead(401, {
        'WWW-Authenticate': `Bearer resource_metadata="${origin}/.well-known/oauth-protected-resource/mcp"`,
      })
      .end()
  })
  cleanups.push(
    () =>
      new Promise<void>((resolve) => {
        server.closeAllConnections()
        server.close(() => resolve())
      }),
  )
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const address = server.address()
  origin = `http://127.0.0.1:${String(typeof address === 'object' && address ? address.port : 0)}`
  return { url: `${origin}/mcp`, requests }
}

/** OpenWaggle's credential store over an empty in-memory backend: no sign-in stored. */
function emptyCredentials() {
  let stored: string | undefined
  return new OpenWaggleMcpCredentialStore(
    {
      withLockAsync: async (fn) => {
        const { result, next } = await fn(stored)
        if (next !== undefined) stored = next
        return result
      },
      persistsWrites: async () => true,
    },
    { lockDir: path.join(root, 'locks'), watchedFiles: [], onError: () => undefined },
  )
}

/** One Run as OpenWaggle starts it: Pi's MCP extension over the Session's pooled connection. */
async function runOnce(url: string) {
  const pool = new McpSessionConnectionPool()
  cleanups.push(() => pool.closeAll())
  const credentials = emptyCredentials()
  cleanups.push(() => credentials.close?.())
  const directory = mkdtempSync(path.join(root, 'run-'))
  const faux = fauxProvider({ provider: 'sign-in-provider', models: [{ id: 'sign-in-model' }] })
  faux.setResponses([() => fauxAssistantMessage('done')])
  const modelRuntime = await ModelRuntime.create({
    credentials: new InMemoryCredentialStore(),
    refreshOnCreate: false,
  })
  modelRuntime.registerNativeProvider(faux.provider)
  await modelRuntime.setRuntimeApiKey(faux.provider.id, 'key')
  const settingsManager = SettingsManager.inMemory({ retry: { enabled: false } })
  const openUrl = vi.fn()
  const resourceLoader = new DefaultResourceLoader({
    cwd: directory,
    agentDir: directory,
    settingsManager,
    noSkills: true,
    noPromptTemplates: true,
    noThemes: true,
    noContextFiles: true,
    extensionFactories: [
      createCodemodeExtension(),
      createMcpExtension({
        loadConfig: () => ({
          servers: [{ name: 'guarded', config: { url }, source: 'test' }],
          errors: [],
        }),
        createTransport: openWaggleMcpTransport(
          { sessionId: SESSION_ID, pool, projectPath: null },
          { transports: new Map() },
        ),
        credentials,
        openUrl,
        startupWaitMs: 5_000,
      }),
    ],
  })
  await resourceLoader.reload()
  const { session } = await createAgentSession({
    cwd: directory,
    agentDir: directory,
    model: faux.getModel(),
    modelRuntime,
    resourceLoader,
    sessionManager: SessionManager.inMemory(directory),
    settingsManager,
  })
  const notify = vi.fn<ExtensionUIContext['notify']>()
  await session.bindExtensions({ uiContext: fromPartial<ExtensionUIContext>({ notify }) })
  await session.prompt('Hello.')
  // Pi tells the Run which servers need attention once every server finished connecting.
  const notices = () => notify.mock.calls.map(([message]) => message)
  await vi.waitFor(
    () => expect(notices().some((notice) => notice.includes('need attention'))).toBe(true),
    { timeout: 20_000 },
  )
  await session.extensionRunner.emit({ type: 'session_shutdown', reason: 'quit' })
  session.dispose()
  return { notices: notices(), openUrl }
}

// QA of PR #640: through the pool, a server answering 401 showed as "connection closed".
describe('an MCP server a Run reaches that needs a sign-in', () => {
  it('tells the Run it needs a sign-in, without starting one', async () => {
    const server = await serverNeedingSignIn()

    const { notices, openUrl } = await runOnce(server.url)

    expect(notices.join('\n')).toContain('guarded: needs sign-in')
    expect(notices.join('\n')).not.toContain('connection closed')
    // A Run never starts a browser sign-in itself: the person signs in from Settings > MCP.
    expect(openUrl).not.toHaveBeenCalled()
    expect(server.requests).toContain('POST /mcp')
  }, 60_000)
})
