import net from 'node:net'
import path from 'node:path'
import * as NodeSocket from '@effect/platform-node/NodeSocket'
import * as Effect from 'effect/Effect'
import { describe, expect, it, onTestFinished } from 'vitest'
import { temporaryTestDirectory } from '../../test-support/temporary-test-directory'

const WRITE_LIMIT_MS = 2_000
const SETTLE_MS = 200

/** A server that destroys each connection when the first bytes arrive. */
async function closingServer() {
  const server = net.createServer((connection) => {
    connection.once('data', () => connection.destroy())
  })
  const endpoint = path.join(await temporaryTestDirectory('ow-closed-write-'), 'peer.sock')
  await new Promise<void>((resolve) => server.listen(endpoint, resolve))
  onTestFinished(() => new Promise<void>((resolve) => server.close(() => resolve())))
  return endpoint
}

const outcome = (write: Effect.Effect<void, unknown>) =>
  Effect.timeoutOption(write, WRITE_LIMIT_MS).pipe(
    Effect.match({
      onFailure: () => 'failed',
      onSuccess: (written) => (written._tag === 'Some' ? 'completed' : 'hung'),
    }),
  )

// Effect 4.2.1 waits for a `drain` that a destroyed socket never emits, so this write hung until
// patches/@effect__platform-node-shared@4.2.1.patch made it fail (DEPENDENCIES.md).
describe('Effect NodeSocket write after the peer closed', () => {
  it('fails instead of waiting forever while no read is pending', async () => {
    const endpoint = await closingServer()
    const outcomes = await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const socket = yield* NodeSocket.makeNet({ path: endpoint })
          const writer = yield* socket.writer
          yield* socket.reader
          const connected = yield* outcome(writer.write('hello'))
          yield* Effect.sleep(SETTLE_MS)
          return [connected, yield* outcome(writer.write('late'))]
        }),
      ),
    )

    expect(outcomes).toEqual(['completed', 'failed'])
  })
})
