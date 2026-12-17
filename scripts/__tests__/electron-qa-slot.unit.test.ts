import fs from 'node:fs/promises'
import net from 'node:net'
import os from 'node:os'
import path from 'node:path'
import { decodeUnknownOrThrow, Schema } from '@shared/schema'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { QaSlotBusyError } from '../electron-qa-lease'
import {
  acquireQaSlot,
  assertQaPortAvailable,
  QA_SLOTS,
  qaMcpServerName,
  qaPortCandidates,
} from '../electron-qa-slot'

const mcpFileSchema = Schema.Struct({
  mcpServers: Schema.Record(Schema.String, Schema.Struct({ args: Schema.Array(Schema.String) })),
})

const lease = (port: number) => ({
  automationIdentity: 'identity',
  directory: `/tmp/lease-${port}`,
  metadata: {
    version: 1 as const,
    launcherPid: 1,
    port,
    profilePath: '/tmp/profile',
    artifactsPath: '/tmp/evidence',
    projectPath: '/project',
  },
})

async function listenOnFreePort() {
  const server = net.createServer()
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject)
    server.listen({ host: '127.0.0.1', port: 0 }, resolve)
  })
  const address = server.address()
  if (address === null || typeof address === 'string') {
    server.close()
    throw new Error('Expected a TCP address.')
  }
  return {
    port: address.port,
    close: () =>
      new Promise<void>((resolve, reject) => {
        server.close((error) => (error ? reject(error) : resolve()))
      }),
  }
}

/** Two ports nothing listens on, so the test never meets a real QA app. */
async function twoFreePorts() {
  const servers = await Promise.all([listenOnFreePort(), listenOnFreePort()])
  await Promise.all(servers.map((server) => server.close()))
  return servers.map((server) => server.port)
}

describe('Electron QA slots', () => {
  it('points one DevTools MCP server in .mcp.json at each pool port', async () => {
    // A QA Worker told to use `electron-devtools-2` must reach the app on that slot's port.
    const mcpFile = decodeUnknownOrThrow(
      mcpFileSchema,
      JSON.parse(await fs.readFile(path.join(process.cwd(), '.mcp.json'), 'utf8')),
    )

    for (const slot of QA_SLOTS) {
      expect(mcpFile.mcpServers[slot.mcpServer]?.args).toContain(
        `--browserUrl=http://127.0.0.1:${slot.port}`,
      )
      expect(qaMcpServerName(slot.port)).toBe(slot.mcpServer)
    }
    expect(qaMcpServerName(9222)).toBeNull()
  })

  it.each([
    { name: 'the whole pool by default', environment: {}, expected: [9223, 9224, 9225] },
    {
      name: 'only the port the caller names',
      environment: { OPENWAGGLE_QA_CDP_PORT: '9400' },
      expected: [9400],
    },
  ])('offers $name', ({ environment, expected }) => {
    expect(qaPortCandidates(environment)).toEqual(expected)
  })

  it.each(['abc', '0', '-1', '9223.5', '70000'])(
    'refuses %s as a port instead of falling back to the pool',
    (configured) => {
      expect(() => qaPortCandidates({ OPENWAGGLE_QA_CDP_PORT: configured })).toThrow(
        'OPENWAGGLE_QA_CDP_PORT must be a TCP port number',
      )
    },
  )

  it('reports a port another process listens on as busy', async () => {
    const server = await listenOnFreePort()
    try {
      await expect(assertQaPortAvailable(server.port)).rejects.toBeInstanceOf(QaSlotBusyError)
    } finally {
      await server.close()
    }
  })

  it('skips busy ports and takes the first free one', async () => {
    const acquire = vi.fn((_projectPath: string, port: number) => Promise.resolve(lease(port)))

    const taken = await acquireQaSlot('/project', {
      candidates: [9223, 9224, 9225],
      assertPortAvailable: (port) =>
        port === 9223
          ? Promise.reject(new QaSlotBusyError('Electron QA port 9223 is already occupied.'))
          : Promise.resolve(),
      acquire,
    })

    expect(taken.metadata.port).toBe(9224)
    expect(acquire).toHaveBeenCalledExactlyOnceWith('/project', 9224)
  })

  it('names what holds every port when none is free', async () => {
    await expect(
      acquireQaSlot('/project', {
        candidates: [9223, 9224],
        assertPortAvailable: (port) =>
          port === 9223
            ? Promise.reject(new QaSlotBusyError('Electron QA port 9223 is already occupied.'))
            : Promise.resolve(),
        acquire: (_projectPath, port) =>
          Promise.reject(new QaSlotBusyError(`owned by launcher PID 42 on port ${port}.`)),
      }),
    ).rejects.toThrow(
      [
        'No hidden Electron QA port is free; Electron was not launched.',
        '- Electron QA port 9223 is already occupied.',
        '- owned by launcher PID 42 on port 9224.',
        'Wait for a run to finish, or stop one with `bun run dev:debug:stop <port>`.',
      ].join('\n'),
    )
  })

  it('does not treat another failure as a busy port', async () => {
    const acquire = vi.fn((_projectPath: string, port: number) => Promise.resolve(lease(port)))

    await expect(
      acquireQaSlot('/project', {
        candidates: [9223, 9224],
        assertPortAvailable: () => Promise.reject(new Error('EACCES')),
        acquire,
      }),
    ).rejects.toThrow('EACCES')
    expect(acquire).not.toHaveBeenCalled()
  })

  describe('with launchers running at the same time', () => {
    const roots: string[] = []

    afterEach(async () => {
      vi.unstubAllEnvs()
      vi.resetModules()
      await Promise.all(
        roots.splice(0).map((root) => fs.rm(root, { recursive: true, force: true })),
      )
    })

    it('gives each its own port and refuses one more than the pool holds', async () => {
      const host = await fs.mkdtemp(path.join(os.tmpdir(), 'openwaggle-qa-host-'))
      roots.push(host)
      vi.stubEnv('OPENWAGGLE_HOST_TMPDIR', host)
      vi.resetModules()
      const slots = await import('../electron-qa-slot')
      const leases = await import('../electron-qa-lease')
      const ports = await twoFreePorts()
      const dependencies = {
        candidates: ports,
        assertPortAvailable: slots.assertQaPortAvailable,
        acquire: leases.acquireQaLease,
      }

      // This process is the live launcher of both leases, as two running launchers would be.
      const first = await slots.acquireQaSlot('/project', dependencies)
      const second = await slots.acquireQaSlot('/project', dependencies)
      try {
        expect([first.metadata.port, second.metadata.port]).toEqual(ports)
        expect(first.metadata.profilePath).not.toBe(second.metadata.profilePath)
        await expect(slots.acquireQaSlot('/project', dependencies)).rejects.toThrow(
          `launcher PID ${process.pid} on port ${second.metadata.port}`,
        )
      } finally {
        await leases.releaseQaLease(first)
        await leases.releaseQaLease(second)
      }
    })
  })
})
