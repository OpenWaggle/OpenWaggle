import fs from 'node:fs/promises'
import net from 'node:net'
import path from 'node:path'
import { describe, expect, it, onTestFinished } from 'vitest'
import { temporaryTestDirectory } from '../../test-support/temporary-test-directory'
import {
  prepareLocalSessionEndpoint,
  removeLocalSessionEndpoint,
  secureLocalSessionEndpoint,
} from '../local-session-endpoint'
import {
  canConnectToLocalSessionHost,
  localSessionHostEndpointHasNoListener,
} from '../local-session-host-connect-probe'

async function listening(endpoint: string) {
  const server = net.createServer((socket) => socket.destroy())
  await new Promise<void>((resolve) => server.listen(endpoint, resolve))
  onTestFinished(() => new Promise<void>((resolve) => server.close(() => resolve())))
  return server
}

/** A socket file nothing listens on: a server bound it and closed without removing it. */
async function staleSocket(endpoint: string) {
  const server = net.createServer()
  await new Promise<void>((resolve) => server.listen(endpoint, resolve))
  // Closing removes the file on Unix; link it aside first and put it back.
  const aside = `${endpoint}.aside`
  await fs.link(endpoint, aside)
  await new Promise<void>((resolve) => server.close(() => resolve()))
  await fs.rename(aside, endpoint)
}

describe('Local Session endpoint', () => {
  it('answers whether anything listens at the endpoint', async () => {
    const directory = await temporaryTestDirectory('ow-endpoint-')
    const endpoint = path.join(directory, 'host.sock')

    await expect(canConnectToLocalSessionHost(endpoint)).resolves.toBe(false)
    await listening(endpoint)
    await expect(canConnectToLocalSessionHost(endpoint)).resolves.toBe(true)
  })

  it('says nothing listens only where the endpoint refuses or is gone', async () => {
    const directory = await temporaryTestDirectory('ow-endpoint-')
    const live = path.join(directory, 'live.sock')
    const stale = path.join(directory, 'stale.sock')
    await listening(live)
    await staleSocket(stale)

    await expect(localSessionHostEndpointHasNoListener(live)).resolves.toBe(false)
    // ECONNREFUSED: a socket file nobody listens on.
    await expect(localSessionHostEndpointHasNoListener(stale)).resolves.toBe(true)
    // ENOENT: no socket file at all.
    await expect(
      localSessionHostEndpointHasNoListener(path.join(directory, 'none.sock')),
    ).resolves.toBe(true)
  })

  // Root reads any folder, so only another user meets the permission error.
  it.skipIf(process.getuid?.() === 0)(
    'judges neither way an endpoint it cannot reach for another reason',
    async () => {
      const directory = await temporaryTestDirectory('ow-endpoint-')
      const closed = path.join(directory, 'closed')
      await fs.mkdir(closed)
      const endpoint = path.join(closed, 'host.sock')
      await listening(endpoint)
      await fs.chmod(closed, 0o000)
      onTestFinished(() => fs.chmod(closed, 0o700))

      // EACCES: something may listen there, so it is neither listening nor known to be gone.
      await expect(canConnectToLocalSessionHost(endpoint)).resolves.toBe(false)
      await expect(localSessionHostEndpointHasNoListener(endpoint)).resolves.toBe(false)
    },
  )

  it('answers no for a probe its signal aborts, and refuses one already aborted', async () => {
    const directory = await temporaryTestDirectory('ow-endpoint-')
    const endpoint = path.join(directory, 'host.sock')
    await listening(endpoint)

    const aborted = AbortSignal.abort(new Error('stopped'))
    await expect(canConnectToLocalSessionHost(endpoint, aborted)).rejects.toThrow('stopped')
    const controller = new AbortController()
    const probe = canConnectToLocalSessionHost(path.join(directory, 'none.sock'), controller.signal)
    controller.abort()
    await expect(probe).resolves.toBe(false)
  })

  it('removes a stale socket and refuses a live one or a path that is no socket', async () => {
    const directory = await temporaryTestDirectory('ow-endpoint-')
    const stale = path.join(directory, 'stale.sock')
    await staleSocket(stale)
    await prepareLocalSessionEndpoint(stale)
    await expect(fs.lstat(stale)).rejects.toMatchObject({ code: 'ENOENT' })

    const live = path.join(directory, 'live.sock')
    await listening(live)
    await expect(prepareLocalSessionEndpoint(live)).rejects.toThrow(
      `A Local Session Host is already listening at ${live}`,
    )

    const file = path.join(directory, 'file.sock')
    await fs.writeFile(file, '')
    await expect(prepareLocalSessionEndpoint(file)).rejects.toThrow(
      `Local Session endpoint is occupied by a non-socket path: ${file}`,
    )
    await expect(prepareLocalSessionEndpoint(path.join(directory, 'none.sock'))).resolves.toBe(
      undefined,
    )
  })

  it('makes the socket owner-only and removes it when present', async () => {
    const directory = await temporaryTestDirectory('ow-endpoint-')
    const stale = path.join(directory, 'stale.sock')
    await staleSocket(stale)

    await secureLocalSessionEndpoint(stale)
    expect((await fs.lstat(stale)).mode & 0o777).toBe(0o600)
    await removeLocalSessionEndpoint(stale)
    await expect(fs.lstat(stale)).rejects.toMatchObject({ code: 'ENOENT' })
    await expect(removeLocalSessionEndpoint(stale)).resolves.toBe(undefined)
  })
})
