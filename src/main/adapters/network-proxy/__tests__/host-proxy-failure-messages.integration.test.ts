import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { fetchPublishedExtensionDirectory } from '../../extensions/extension-directory-repository'
import { setHostProxySetting } from '../network-proxy-module'
import { closedPort, snapshotFetchGlobals } from './host-proxy.test-support'

vi.mock('electron', () => ({ safeStorage: { isEncryptionAvailable: () => false }, shell: {} }))

const { inspectMcpServer } = await import('../../pi/mcp/pi-mcp-server-runtime-service')

/*
 * ADR 0107: `fetch` reports a request it could not send as "fetch failed". A path that shows that
 * message names the dead proxy instead, and only when the request went through the proxy.
 */
let restoreFetchGlobals: () => void = () => undefined
let root = ''
beforeAll(() => {
  restoreFetchGlobals = snapshotFetchGlobals()
  mkdirSync('.tmp', { recursive: true })
  root = mkdtempSync(path.resolve('.tmp', 'host-proxy-failures-'))
})
afterEach(async () => {
  await setHostProxySetting(undefined)
})
afterAll(() => {
  restoreFetchGlobals()
  rmSync(root, { recursive: true, force: true })
})

async function inspect(url: string) {
  const roots = { homeDir: path.join(root, 'home'), piAgentDir: path.join(root, 'home', '.pi') }
  const file = path.join(roots.homeDir, '.openwaggle', 'mcp.json')
  mkdirSync(path.dirname(file), { recursive: true })
  writeFileSync(file, JSON.stringify({ mcpServers: { remote: { url } } }))
  return inspectMcpServer({ projectPath: null, name: 'remote' }, roots)
}

describe('a request the Host proxy could not send', () => {
  it("names the proxy in an MCP server's check", async () => {
    const port = await closedPort()
    await setHostProxySetting(`http://127.0.0.1:${port}`)

    const inspection = await inspect('http://mcp.proxy-test.invalid/mcp')

    expect(inspection.state).toBe('failed')
    expect(inspection.error).toContain(`The proxy http://127.0.0.1:${port} failed`)
  })

  it('does not name the proxy for an MCP server reached directly', async () => {
    const port = await closedPort()
    await setHostProxySetting(`http://127.0.0.1:${port}`)

    const inspection = await inspect(`http://127.0.0.1:${port}/mcp`)

    expect(inspection.state).toBe('failed')
    expect(inspection.error).not.toContain('The proxy')
  })

  it('names the proxy when the extension list cannot be fetched', async () => {
    const port = await closedPort()
    await setHostProxySetting(`http://127.0.0.1:${port}`)

    await expect(
      fetchPublishedExtensionDirectory(
        (url, init) => fetch(url, init),
        'http://extensions.proxy-test.invalid/directory.json',
      ),
    ).rejects.toThrow(
      new RegExp(
        `^Could not reach openwaggle\\.ai: The proxy http://127\\.0\\.0\\.1:${port} failed`,
        'u',
      ),
    )
  })
})
