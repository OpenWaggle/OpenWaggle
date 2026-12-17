import { once } from 'node:events'
import net from 'node:net'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { temporaryTestDirectory } from '../../test-support/temporary-test-directory'
import { LocalSessionFrameReader, writeLocalSessionFrame } from '../local-session-client-connection'
import {
  connectLocalSessionSocket,
  type LocalSessionClientSocket,
} from '../local-session-client-socket'
import { encodeLocalSessionFrame } from '../local-session-framing'

const FRAME_COUNT = 200
const FRAME_PAYLOAD_BYTES = 32 * 1024

describe('Local Session frame reader', () => {
  const sockets: net.Socket[] = []
  const clients: LocalSessionClientSocket[] = []
  const servers: net.Server[] = []

  afterEach(async () => {
    for (const socket of sockets.splice(0)) socket.destroy()
    for (const client of clients.splice(0)) client.destroy()
    await Promise.all(
      servers.splice(0).map(
        (server) =>
          new Promise<void>((resolve) => {
            server.close(() => resolve())
          }),
      ),
    )
  })

  async function connectedPair() {
    const server = net.createServer()
    servers.push(server)
    const endpoint = path.join(await temporaryTestDirectory('ow-reader-'), 'host.sock')
    server.listen(endpoint)
    await once(server, 'listening')
    const accepted = once(server, 'connection')
    const client = await connectLocalSessionSocket(endpoint, 1_000)
    clients.push(client)
    const [peer] = await accepted
    if (!(peer instanceof net.Socket)) throw new Error('Expected a Local Session server socket.')
    sockets.push(peer)
    return { client, peer }
  }

  it('pauses transport reads while its consumer handles the current frame', async () => {
    const { client, peer } = await connectedPair()
    const reader = new LocalSessionFrameReader(client)
    const first = reader.next()
    const frames = Array.from({ length: FRAME_COUNT }, (_, index) =>
      encodeLocalSessionFrame({ index, payload: 'x'.repeat(FRAME_PAYLOAD_BYTES) }),
    )

    expect(peer.write(Buffer.concat(frames))).toBe(false)
    await expect(first).resolves.toMatchObject({ index: 0 })

    expect(client.reading.isOpen()).toBe(false)
    expect(reader.bufferedFrameCount()).toBeLessThan(FRAME_COUNT)
  })

  it('fails a waiting read and later writes once the Host closes the connection', async () => {
    const { client, peer } = await connectedPair()
    const reader = new LocalSessionFrameReader(client)
    const next = reader.next()
    peer.destroy()

    await expect(next).rejects.toMatchObject({
      name: 'LocalSessionHostConnectionClosedError',
      code: 'ECONNRESET',
    })
    await expect(writeLocalSessionFrame(client, { kind: 'late' })).rejects.toThrow(
      'Local Session Host connection closed.',
    )
  })

  // A write the Host never drains ends when the connection closes instead of waiting forever.
  it('ends a write the Host stopped reading when the connection closes', async () => {
    const { client, peer } = await connectedPair()
    const reader = new LocalSessionFrameReader(client)
    peer.pause()
    const large = new Uint8Array(8 * 1024 * 1024)
    const writing = client.write(large)
    const next = reader.next()
    peer.destroy()

    await expect(next).rejects.toThrow()
    await expect(writing).rejects.toThrow()
  })

  it('reports a refused endpoint with Node’s own error', async () => {
    const endpoint = path.join(await temporaryTestDirectory('ow-reader-'), 'none.sock')
    await expect(connectLocalSessionSocket(endpoint, 1_000)).rejects.toMatchObject({
      code: 'ENOENT',
    })
  })
})
