import * as Effect from 'effect/Effect'
import * as FileSystem from 'effect/FileSystem'
import { Schema } from '@shared/schema'
import { decodeLocalSessionNegotiationResult } from '@shared/schemas/local-session-protocol'
import type { LocalSessionProfileAuthority } from '@shared/types/local-session-profile'
import {
  LOCAL_SESSION_PROTOCOL_NAME,
  LOCAL_SESSION_SUPPORTED_REVISIONS,
} from '@shared/types/local-session-protocol'
import {
  LocalSessionClientProtocolError,
  LocalSessionClientTimeoutError,
  LocalSessionHostUnavailableError,
  LocalSessionHostUpgradePendingError,
  localSessionClientProtocolError,
} from './local-session-client-protocol-error'
import { isWindowsPipe } from './local-session-endpoint'
import { runPlatformEffect } from '../platform/platform-services'
import {
  connectLocalSessionSocket,
  type LocalSessionClientSocket,
} from './local-session-client-socket'
import { encodeLocalSessionFrame, LocalSessionFrameDecoder } from './local-session-framing'
import type { LocalSessionHostPaths } from './local-session-paths'
import {
  createLocalSessionServerAuthenticationRequest,
  verifyLocalSessionServerAuthenticationResponse,
} from './local-session-server-authentication'

export const LOCAL_SESSION_DEFAULT_CLIENT_TIMEOUT_MS = 10_000

export { LocalSessionHostUpgradePendingError } from './local-session-client-protocol-error'

/** A reader failure handed to the waiting `next`, which rejects with its error. */
class ReaderFailure {
  readonly error: Error

  constructor(error: Error) {
    this.error = error
  }
}

const errorFrameKindSchema = Schema.Struct({ kind: Schema.Literal('error') })

export class LocalSessionFrameReader {
  private readonly decoder = new LocalSessionFrameDecoder()
  private readonly pending: unknown[] = []
  private waiter: ((value: unknown) => void) | null = null
  private failure: Error | null = null

  private readonly socket: LocalSessionClientSocket

  constructor(socket: LocalSessionClientSocket) {
    this.socket = socket
    socket.pause()
    socket.listen({
      data: (chunk) => {
        try {
          for (const value of this.decoder.push(
            Buffer.from(chunk.buffer, chunk.byteOffset, chunk.byteLength),
          )) {
            this.push(value)
          }
        } catch (error) {
          this.fail(error instanceof Error ? error : new Error(String(error)))
        }
      },
      close: (error) => this.fail(error),
    })
  }

  private push(value: unknown) {
    if (!this.waiter) {
      this.pending.push(value)
      return
    }
    const waiter = this.waiter
    this.waiter = null
    this.socket.pause()
    waiter(value)
  }

  private fail(error: Error) {
    if (this.failure) return
    this.failure = error
    this.socket.pause()
    if (!this.waiter) return
    const waiter = this.waiter
    this.waiter = null
    waiter(new ReaderFailure(error))
  }

  async next(timeoutMs?: number) {
    if (this.pending.length > 0) return this.pending.shift()
    if (this.failure) throw this.failure
    return new Promise<unknown>((resolve, reject) => {
      const timer =
        timeoutMs === undefined
          ? undefined
          : setTimeout(() => {
              this.waiter = null
              this.socket.pause()
              reject(
                new LocalSessionClientTimeoutError('Timed out waiting for the Local Session Host.'),
              )
            }, timeoutMs)
      this.waiter = (value) => {
        if (timer) clearTimeout(timer)
        if (value instanceof ReaderFailure) {
          reject(value.error)
          return
        }
        resolve(value)
      }
      this.socket.resume()
    })
  }

  bufferedFrameCount() {
    return this.pending.length
  }
}

export type LocalSessionClientKind = 'gui' | 'cli' | 'mcp' | 'internal'

export interface LocalSessionClientConnectionInput {
  readonly paths: LocalSessionHostPaths
  readonly clientKind?: LocalSessionClientKind
  readonly clientVersion: string
  readonly workingDirectory?: string
  readonly profile?: string
  readonly transientAuthority?: LocalSessionProfileAuthority
  readonly profileCredential?: string
  readonly timeoutMs?: number
  readonly signal?: AbortSignal
  /** Test and forward-compatibility hook; ordinary clients advertise supported revisions. */
  readonly supportedRevisions?: readonly number[]
}

export interface ResolvedLocalSessionClientAuthentication {
  readonly credential: string
  readonly serverAuthentication?: {
    readonly credential: string
    readonly profile?: string
  }
}

/**
 * Reads the local-user credential. A failure rejects with Node's own error, whose `ENOENT` the
 * window and the CLI show as a missing credential file and read to tell a stopped Host apart.
 */
function readCredentialFile(path: string) {
  return runPlatformEffect(
    FileSystem.FileSystem.use((fs) => fs.readFileString(path)).pipe(
      Effect.mapError((error) => (error.cause instanceof Error ? error.cause : error)),
    ),
  )
}

export async function resolveLocalSessionClientAuthentication(
  input: Pick<LocalSessionClientConnectionInput, 'paths' | 'profile' | 'profileCredential'>,
  readLocalUserCredential: (path: string) => Promise<string> = readCredentialFile,
) {
  if (input.profile !== undefined) {
    if (input.profile.length === 0) throw new Error('A Local Session profile name is required.')
    if (!input.profileCredential) throw new Error('A Local Session credential is required.')
    const authentication: ResolvedLocalSessionClientAuthentication = {
      credential: input.profileCredential,
      ...(isWindowsPipe(input.paths.endpoint)
        ? {
            serverAuthentication: {
              credential: input.profileCredential,
              profile: input.profile,
            },
          }
        : {}),
    }
    return authentication
  }
  const credential = (await readLocalUserCredential(input.paths.credentialPath)).trim()
  if (!credential) throw new Error('A Local Session credential is required.')
  const authentication: ResolvedLocalSessionClientAuthentication = {
    credential,
    ...(isWindowsPipe(input.paths.endpoint) ? { serverAuthentication: { credential } } : {}),
  }
  return authentication
}

export async function authenticateLocalSessionServer(input: {
  readonly socket: LocalSessionClientSocket
  readonly reader: LocalSessionFrameReader
  readonly credential: string
  readonly profile?: string
  readonly timeoutMs: number
}) {
  const request = createLocalSessionServerAuthenticationRequest(input.profile)
  await writeLocalSessionFrame(input.socket, request)
  const value = await input.reader.next(input.timeoutMs)
  try {
    await verifyLocalSessionServerAuthenticationResponse({
      value,
      request,
      credential: input.credential,
    })
  } catch (cause) {
    throw new LocalSessionClientProtocolError(
      'authentication_failed',
      cause instanceof Error ? cause.message : 'Local Session authentication failed.',
      // The client refused the Session Host's identity proof itself.
      { cause, errorKind: 'authentication' },
    )
  }
}

export async function openLocalSessionConnection(input: LocalSessionClientConnectionInput) {
  throwIfAborted(input.signal)
  const timeoutMs = input.timeoutMs ?? LOCAL_SESSION_DEFAULT_CLIENT_TIMEOUT_MS
  const authentication = await resolveLocalSessionClientAuthentication(input)
  throwIfAborted(input.signal)
  const socket = await connectLocalSessionSocket(input.paths.endpoint, timeoutMs, input.signal)
  const reader = new LocalSessionFrameReader(socket)
  const detachAbort = attachConnectionAbortSignal(socket, input.signal)
  try {
    if (authentication.serverAuthentication) {
      await authenticateLocalSessionServer({
        socket,
        reader,
        credential: authentication.serverAuthentication.credential,
        ...(authentication.serverAuthentication.profile !== undefined
          ? { profile: authentication.serverAuthentication.profile }
          : {}),
        timeoutMs,
      })
    }
    await writeLocalSessionFrame(socket, {
      protocol: LOCAL_SESSION_PROTOCOL_NAME,
      supportedRevisions: input.supportedRevisions ?? [...LOCAL_SESSION_SUPPORTED_REVISIONS],
      clientKind: input.clientKind ?? 'cli',
      clientVersion: input.clientVersion,
      ...(input.workingDirectory ? { workingDirectory: input.workingDirectory } : {}),
      ...(input.profile ? { profile: input.profile } : {}),
      ...(input.transientAuthority ? { transientAuthority: input.transientAuthority } : {}),
      credential: authentication.credential,
    })
    const negotiationFrame = await reader.next(timeoutMs)
    if (Schema.is(errorFrameKindSchema)(negotiationFrame)) {
      throw localSessionClientProtocolError(
        negotiationFrame,
        'Local Session authentication failed.',
      )
    }
    const negotiation = decodeLocalSessionNegotiationResult(negotiationFrame)
    if (!negotiation.accepted) {
      if (negotiation.code === 'host_upgrade_pending') {
        throw new LocalSessionHostUpgradePendingError(
          negotiation.hostInstanceId,
          negotiation.blockingRuns,
          negotiation.blockingOperations,
        )
      }
      throw new LocalSessionHostUnavailableError(
        'The Local Session Host has no compatible transport revision.',
        { incompatible: true },
      )
    }
    return { socket, reader, negotiation, timeoutMs }
  } catch (error) {
    socket.destroy()
    throw error
  } finally {
    detachAbort()
  }
}

function throwIfAborted(signal?: AbortSignal) {
  signal?.throwIfAborted()
}

function attachConnectionAbortSignal(socket: LocalSessionClientSocket, signal?: AbortSignal) {
  if (!signal) return () => undefined
  if (signal.aborted) {
    socket.destroy()
    signal.throwIfAborted()
  }
  const abort = () => socket.destroy(abortError(signal))
  signal.addEventListener('abort', abort, { once: true })
  return () => signal.removeEventListener('abort', abort)
}

function abortError(signal?: AbortSignal) {
  if (signal?.reason instanceof Error) return signal.reason
  const error = new Error('Local Session Host connection aborted.')
  error.name = 'AbortError'
  return error
}

export function writeLocalSessionFrame(socket: LocalSessionClientSocket, value: unknown) {
  return socket.write(encodeLocalSessionFrame(value))
}
