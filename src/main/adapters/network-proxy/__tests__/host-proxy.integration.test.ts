import { execFile } from 'node:child_process'
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest'
import { getSafeChildEnv, getSourceControlCliEnv, liveProcessEnvironment } from '../../../env'
import { PROXY_VARIABLES } from '../../../host-proxy-environment'
import { createSecureMcpFetch } from '../../mcp/runtime/secure-fetch'
import { refreshHostProxy, setHostProxySetting } from '../network-proxy-module'
import { askModel } from '../../pi/__tests__/pi-model-request.test-support'
import {
  closeTestServers,
  GITHUB_HOST,
  MODEL_HOST,
  readPullRequest,
  snapshotFetchGlobals,
  startRoutingProxy,
  startTarget,
} from './host-proxy.test-support'

/*
 * ADR 0107. Before it, with `HTTPS_PROXY` exported, Node sent the requests below straight to
 * their hosts and the proxy saw nothing (Bun's own `fetch` does follow the variables, so on the
 * Bun tier only the setting cases failed): nothing in the Host applied a proxy to `fetch`.
 */
let restoreFetchGlobals: () => void = () => undefined
beforeAll(() => {
  restoreFetchGlobals = snapshotFetchGlobals()
})
afterEach(async () => {
  for (const name of PROXY_VARIABLES) Reflect.deleteProperty(liveProcessEnvironment(), name)
  await setHostProxySetting(undefined)
  await closeTestServers()
})
afterAll(() => restoreFetchGlobals())

function runGit(args: readonly string[]) {
  return new Promise<void>((resolve) => {
    execFile('git', args, { env: getSourceControlCliEnv(), timeout: 10_000 }, () => resolve())
  })
}

describe('the Host proxy', () => {
  it("sends a Run's model request and a GitHub read through Pi's httpProxy setting", async () => {
    const proxy = await startRoutingProxy(await startTarget(), { credentials: 'ana:pa ss' })
    await setHostProxySetting(`http://ana:pa%20ss@127.0.0.1:${proxy.port}`)

    const reply = await askModel(`http://${MODEL_HOST}/v1`)
    const github = await readPullRequest(`http://${GITHUB_HOST}`)

    expect(reply.stopReason).toBe('stop')
    expect(github.ok).toBe(true)
    expect(proxy.forwarded).toEqual([
      { method: 'CONNECT', target: `${MODEL_HOST}:80` },
      { method: 'CONNECT', target: `${GITHUB_HOST}:80` },
    ])
    expect(proxy.authorizations).toContain('ana:pa ss')
  })

  it('sends an MCP server request through the proxy, past the address it pinned', async () => {
    const proxy = await startRoutingProxy(await startTarget())
    await setHostProxySetting(proxy.origin)
    const mcpFetch = createSecureMcpFetch({
      baseUrl: new URL('http://mcp.proxy-test.invalid/mcp'),
      allowPlainHttp: true,
      resolveHostname: async () => [{ address: '93.184.216.34', family: 4 }],
    })

    const response = await mcpFetch('http://mcp.proxy-test.invalid/mcp', { method: 'POST' })

    await expect(response.json()).resolves.toEqual({ number: 1 })
    expect(proxy.forwarded).toEqual([{ method: 'CONNECT', target: 'mcp.proxy-test.invalid:80' }])
    await mcpFetch.close()
  })

  it('gives the commands it starts the proxy of the setting, loopback left out', async () => {
    const proxy = await startRoutingProxy(await startTarget())
    await setHostProxySetting(`127.0.0.1:${proxy.port}`)

    const address = `http://127.0.0.1:${proxy.port}`
    expect(getSafeChildEnv()).toMatchObject({ HTTPS_PROXY: address, http_proxy: address })
    expect(getSourceControlCliEnv().NO_PROXY).toBe('localhost,127.0.0.1,::1')
    await runGit(['ls-remote', 'http://git.proxy-test.invalid/repository.git'])

    expect(proxy.forwarded[0]?.target).toBe(
      'http://git.proxy-test.invalid/repository.git/info/refs?service=git-upload-pack',
    )
  })

  it('follows HTTPS_PROXY from the environment while the setting is empty', async () => {
    const proxy = await startRoutingProxy(await startTarget())
    liveProcessEnvironment().HTTPS_PROXY = proxy.origin
    liveProcessEnvironment().HTTP_PROXY = proxy.origin
    await refreshHostProxy()

    const reply = await askModel(`http://${MODEL_HOST}/v1`)

    expect(reply.stopReason).toBe('stop')
    expect(proxy.forwarded).toEqual([{ method: 'CONNECT', target: `${MODEL_HOST}:80` }])
  })

  it('reaches NO_PROXY hosts and loopback directly', async () => {
    const port = await startTarget()
    const proxy = await startRoutingProxy(port)
    liveProcessEnvironment().HTTP_PROXY = proxy.origin
    liveProcessEnvironment().NO_PROXY = 'direct.proxy-test.invalid'
    await refreshHostProxy()

    const direct = await readPullRequest('http://direct.proxy-test.invalid')
    const loopback = await readPullRequest(`http://127.0.0.1:${port}`)

    // Sent direct, the name resolves nowhere.
    expect(direct.ok ? null : direct.failure.message).toMatch(
      /^Could not reach GitHub at github\.com/u,
    )
    expect(direct.ok ? null : direct.failure.message).not.toContain('The proxy')
    expect(loopback.ok).toBe(true)
    expect(proxy.forwarded).toEqual([])
  })

  it('goes back to the direct route when the setting is cleared', async () => {
    const proxy = await startRoutingProxy(await startTarget())
    liveProcessEnvironment().HTTPS_PROXY = 'http://user.example:1'
    await setHostProxySetting(proxy.origin)
    expect(liveProcessEnvironment().HTTPS_PROXY).toBe(proxy.origin)

    await setHostProxySetting(undefined)

    expect(liveProcessEnvironment().HTTPS_PROXY).toBe('http://user.example:1')
    expect(liveProcessEnvironment().HTTP_PROXY).toBeUndefined()
  })
})
