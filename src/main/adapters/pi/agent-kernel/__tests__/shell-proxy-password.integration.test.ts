import {
  createBashToolDefinition,
  createLocalBashOperations,
} from '@earendil-works/pi-coding-agent'
import { fromPartial } from '@total-typescript/shoehorn'
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import {
  closeTestServers,
  snapshotFetchGlobals,
  startRoutingProxy,
  startTarget,
} from '../../../network-proxy/__tests__/host-proxy.test-support'
import { setHostProxySetting } from '../../../network-proxy/network-proxy-module'
import { withShellProxyPasswordRedaction } from '../shell-proxy-password'

const USER = 'ana'
const PASSWORD = 's3cr@t'
const ENCODED_PASSWORD = 's3cr%40t'

/**
 * A command that prints the proxy address and its password decoded, then sends one request
 * through the proxy with the credentials it found in its environment.
 */
const SCRIPT = [
  'const proxy = new URL(process.env.HTTPS_PROXY)',
  'console.log(process.env.HTTPS_PROXY)',
  'console.log(decodeURIComponent(proxy.password))',
  'const credentials = decodeURIComponent(proxy.username) + ":" + decodeURIComponent(proxy.password)',
  'const authorization = "Basic " + Buffer.from(credentials).toString("base64")',
  'require("node:http").get({ host: proxy.hostname, port: proxy.port, path: "http://repo.invalid/r",',
  '  headers: { host: "repo.invalid", "proxy-authorization": authorization } }, (response) => {',
  '  response.on("data", (chunk) => process.stdout.write(chunk)) })',
].join('\n')

let restoreFetchGlobals: () => void = () => undefined

beforeAll(() => {
  restoreFetchGlobals = snapshotFetchGlobals()
})

afterEach(async () => {
  await setHostProxySetting(undefined)
  vi.unstubAllEnvs()
  await closeTestServers()
})

afterAll(() => {
  restoreFetchGlobals()
})

async function runShell() {
  const tool = createBashToolDefinition(process.cwd(), {
    operations: withShellProxyPasswordRedaction(createLocalBashOperations()),
  })
  const command = `'${process.execPath}' -e '${SCRIPT}'`
  const context = fromPartial<Parameters<typeof tool.execute>[4]>({
    sessionManager: { getSessionId: () => 'session', getSessionFile: () => undefined },
  })
  const result = await tool.execute('call', { command }, undefined, undefined, context)
  return result.content.map((part) => (part.type === 'text' ? part.text : '')).join('')
}

async function credentialedProxy() {
  const proxy = await startRoutingProxy(await startTarget(), {
    credentials: `${USER}:${PASSWORD}`,
  })
  return { proxy, address: `http://${USER}:${ENCODED_PASSWORD}@127.0.0.1:${String(proxy.port)}` }
}

describe("a Run's shell behind a proxy with a password (ADR 0107)", () => {
  it.each([
    ["Pi's httpProxy setting", (address: string) => setHostProxySetting(address)],
    ["the shell's variables", (address: string) => vi.stubEnv('HTTPS_PROXY', address)],
  ])('hides it from %s in the output, as written and decoded', async (_source, setProxy) => {
    const { proxy, address } = await credentialedProxy()
    await setProxy(address)

    const output = await runShell()

    expect(output).toBe(
      `http://${USER}:[redacted]@127.0.0.1:${String(proxy.port)}\n[redacted]\n{"number":1}`,
    )
    expect(output).not.toContain(ENCODED_PASSWORD)
    expect(output).not.toContain(PASSWORD)
    expect(proxy.authorizations).toEqual([`${USER}:${PASSWORD}`])
    expect(proxy.forwarded).toEqual([{ method: 'GET', target: 'http://repo.invalid/r' }])
  })
})
