import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { McpClient } from '@earendil-works/pi-mcp'
import { afterEach, describe, it } from 'vitest'
import { McpSessionConnectionPool } from '../../../mcp/pool/mcp-session-connection-pool'
import { mcpStdioLauncherArgs } from '../../../../test-support/script-fixtures'
import { openPiMcpUpstream } from '../pi-mcp-upstream'

const pools: McpSessionConnectionPool[] = []

afterEach(async () => {
  await Promise.all(pools.splice(0).map((pool) => pool.closeAll()))
})

function isRunning(pid: number) {
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}

async function waitUntil(predicate: () => boolean, timeoutMs = 5_000) {
  const deadline = Date.now() + timeoutMs
  while (!predicate()) {
    if (Date.now() > deadline) throw new Error('Timed out')
    await new Promise((resolve) => setTimeout(resolve, 50))
  }
}

describe.skipIf(process.platform === 'win32')('stdio servers in a process group', () => {
  it('stops the server even when the launcher it ran under has already exited', async () => {
    const directory = mkdtempSync(path.join(tmpdir(), 'ow-mcp-group-'))
    const pidFile = path.join(directory, 'server.pid')
    const pool = new McpSessionConnectionPool()
    pools.push(pool)
    const entry = {
      name: 'fixture',
      config: {
        command: process.execPath,
        // A launcher that starts the server in its process group and exits at once, as some
        // wrappers do. The server ignores stdin closing and writes its pid to the file.
        args: mcpStdioLauncherArgs('exit', 'whoami-ignoring-stdin-close'),
        env: { MCP_FIXTURE_STARTS: pidFile },
      },
      source: 'test',
    }
    const client = new McpClient({ name: 'pi', version: '1' })
    try {
      // The launcher's exit ends the connection; the server it started must not outlive it.
      await client
        .connect(
          pool.lease('s1', {
            name: 'fixture',
            fingerprint: 'v1',
            open: () =>
              openPiMcpUpstream({
                entry,
                transport: 'stdio',
                cwd: directory,
                authProvider: undefined,
              }),
          }),
        )
        .catch(() => undefined)
      await waitUntil(() => existsSync(pidFile) && readFileSync(pidFile, 'utf8').length > 0)
      const pid = Number(readFileSync(pidFile, 'utf8').split(' ')[0])
      await pool.closeSession('s1')

      await waitUntil(() => !isRunning(pid))
    } finally {
      rmSync(directory, { recursive: true, force: true })
    }
  })

  it('stops the group of a launcher whose pipes closed before the connection did', async () => {
    const directory = mkdtempSync(path.join(tmpdir(), 'ow-mcp-group-'))
    const pidFile = path.join(directory, 'helper.pid')
    const pool = new McpSessionConnectionPool()
    pools.push(pool)
    const entry = {
      name: 'fixture',
      config: {
        command: process.execPath,
        // A launcher that starts a helper in its process group without sharing its pipes, then
        // exits: its pipes close at once, so pi-mcp forgets the process before OpenWaggle stops
        // the group.
        args: mcpStdioLauncherArgs('detach', 'whoami-ignoring-stdin-close'),
        env: { MCP_FIXTURE_STARTS: pidFile },
      },
      source: 'test',
    }
    const client = new McpClient({ name: 'pi', version: '1' })
    try {
      await client
        .connect(
          pool.lease('s1', {
            name: 'fixture',
            fingerprint: 'v1',
            open: () =>
              openPiMcpUpstream({
                entry,
                transport: 'stdio',
                cwd: directory,
                authProvider: undefined,
              }),
          }),
        )
        .catch(() => undefined)
      await waitUntil(() => existsSync(pidFile) && readFileSync(pidFile, 'utf8').length > 0)
      const pid = Number(readFileSync(pidFile, 'utf8').split(' ')[0])
      await pool.closeSession('s1')

      await waitUntil(() => !isRunning(pid))
    } finally {
      rmSync(directory, { recursive: true, force: true })
    }
  })
})
