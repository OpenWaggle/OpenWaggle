import { once } from 'node:events'
import net from 'node:net'
import path from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  authenticateLocalSessionServer,
  LocalSessionFrameReader,
  resolveLocalSessionClientAuthentication,
} from '../local-session-client-connection'
import { temporaryTestDirectory } from '../../test-support/temporary-test-directory'
import {
  connectLocalSessionSocket,
  type LocalSessionClientSocket,
} from '../local-session-client-socket'
import { encodeLocalSessionFrame, LocalSessionFrameDecoder } from '../local-session-framing'
import { resolveLocalSessionHostPaths } from '../local-session-paths'
import {
  createLocalSessionServerAuthenticationRequest,
  createLocalSessionServerAuthenticationResponse,
  createLocalSessionServerAuthenticator,
  verifyLocalSessionServerAuthenticationResponse,
} from '../local-session-server-authentication'
import { createProfileCredentialVerifier, generateProfileCredential } from '../profile-credential'

const CREDENTIAL = 'a'.repeat(43)

describe('Local Session server authentication', () => {
  const sockets: net.Socket[] = []
  const clients: LocalSessionClientSocket[] = []
  const servers: net.Server[] = []

  afterEach(async () => {
    for (const socket of sockets) socket.destroy()
    for (const client of clients.splice(0)) client.destroy()
    await Promise.all(
      servers.map(
        (server) =>
          new Promise<void>((resolve) => {
            server.close(() => resolve())
          }),
      ),
    )
  })

  it('accepts a response bound to the client nonce and local credential', async () => {
    const request = { kind: 'server-authentication-request' as const, nonce: 'b'.repeat(43) }
    const response = createLocalSessionServerAuthenticationResponse(request, CREDENTIAL)

    await expect(
      verifyLocalSessionServerAuthenticationResponse({
        value: response,
        request,
        credential: CREDENTIAL,
      }),
    ).resolves.toBeUndefined()
  })

  it.each([
    { name: 'an undeclared member', extra: { scope: 'all' } },
    { name: 'an explicitly undefined profile', extra: { profile: undefined } },
    { name: 'an empty profile', extra: { profile: '' } },
  ])('refuses a request with $name', ({ extra }) => {
    const request = { kind: 'server-authentication-request', nonce: 'b'.repeat(43), ...extra }

    expect(() => createLocalSessionServerAuthenticationResponse(request, CREDENTIAL)).toThrow(
      'Invalid Local Session server-authentication request.',
    )
  })

  it('authenticates a Windows profile without reading the owner credential', async () => {
    const profile = 'restricted-worker'
    const profileCredential = generateProfileCredential()
    const verifier = await createProfileCredentialVerifier(profileCredential)
    const readOwnerCredential = vi.fn(async () => {
      throw Object.assign(new Error('Access denied.'), { code: 'EACCES' })
    })
    const authentication = await resolveLocalSessionClientAuthentication(
      {
        paths: {
          ...resolveLocalSessionHostPaths({
            userDataRoot: 'C:\\Users\\owner\\OpenWaggle',
            platform: 'win32',
          }),
          endpoint: '\\\\.\\pipe\\openwaggle-profile-test',
        },
        profile,
        profileCredential,
      },
      readOwnerCredential,
    )
    const received: unknown[] = []
    const authenticateServer = createLocalSessionServerAuthenticator({
      localUserCredential: CREDENTIAL,
      resolveProfileCredentialVerifier: async (requestedProfile) =>
        requestedProfile === profile ? verifier : null,
    })
    const server = net.createServer((socket) => {
      sockets.push(socket)
      const decoder = new LocalSessionFrameDecoder()
      socket.on('data', (chunk) => {
        for (const value of decoder.push(chunk)) {
          received.push(value)
          void authenticateServer(value).then((response) => {
            socket.write(encodeLocalSessionFrame(response))
          })
        }
      })
    })
    servers.push(server)
    const endpoint = path.join(await temporaryTestDirectory('ow-auth-'), 'host.sock')
    server.listen(endpoint)
    await once(server, 'listening')
    const client = await connectLocalSessionSocket(endpoint, 1_000)
    clients.push(client)
    const serverAuthentication = authentication.serverAuthentication
    if (!serverAuthentication?.profile) {
      throw new Error('Expected Windows profile server authentication.')
    }

    await expect(
      authenticateLocalSessionServer({
        socket: client,
        reader: new LocalSessionFrameReader(client),
        credential: serverAuthentication.credential,
        profile: serverAuthentication.profile,
        timeoutMs: 1_000,
      }),
    ).resolves.toBeUndefined()

    expect(readOwnerCredential).not.toHaveBeenCalled()
    expect(received).toHaveLength(1)
    expect(received[0]).toMatchObject({ kind: 'server-authentication-request', profile })
    expect(JSON.stringify(received)).not.toContain(profileCredential)
  })

  it('rejects a profile proof when the caller credential does not match the stored verifier', async () => {
    const profile = 'restricted-worker'
    const credential = generateProfileCredential()
    const verifier = await createProfileCredentialVerifier(credential)
    const request = createLocalSessionServerAuthenticationRequest(profile)
    const authenticateServer = createLocalSessionServerAuthenticator({
      localUserCredential: CREDENTIAL,
      resolveProfileCredentialVerifier: async () => verifier,
    })
    const response = await authenticateServer(request)

    await expect(
      verifyLocalSessionServerAuthenticationResponse({
        value: response,
        request,
        credential: generateProfileCredential(),
      }),
    ).rejects.toThrow('identity verification failed')
  })

  it('never sends the reusable credential to a spoof server with an invalid proof', async () => {
    const received: unknown[] = []
    const server = net.createServer((socket) => {
      sockets.push(socket)
      const decoder = new LocalSessionFrameDecoder()
      socket.on('data', (chunk) => {
        for (const value of decoder.push(chunk)) {
          received.push(value)
          if (received.length === 1) {
            if (
              typeof value !== 'object' ||
              value === null ||
              !('nonce' in value) ||
              typeof value.nonce !== 'string'
            ) {
              throw new Error('Spoof server received an invalid authentication request.')
            }
            const request = value
            socket.write(
              encodeLocalSessionFrame({
                kind: 'server-authentication-response',
                nonce: request.nonce,
                proof: 'z'.repeat(43),
              }),
            )
          }
        }
      })
    })
    servers.push(server)
    const endpoint = path.join(await temporaryTestDirectory('ow-auth-'), 'host.sock')
    server.listen(endpoint)
    await once(server, 'listening')
    const client = await connectLocalSessionSocket(endpoint, 1_000)
    clients.push(client)

    await expect(
      authenticateLocalSessionServer({
        socket: client,
        reader: new LocalSessionFrameReader(client),
        credential: CREDENTIAL,
        timeoutMs: 1_000,
      }),
    ).rejects.toMatchObject({
      name: 'LocalSessionClientProtocolError',
      code: 'authentication_failed',
      message: expect.stringContaining('identity verification failed'),
    })
    await new Promise((resolve) => setImmediate(resolve))

    expect(received).toHaveLength(1)
    expect(JSON.stringify(received)).not.toContain(CREDENTIAL)
  })
})
