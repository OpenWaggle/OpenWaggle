import { ATTACHMENT, BYTES_PER_KIBIBYTE } from '@shared/constants/resource-limits'
import { ATTACHMENT_IMAGE_UPLOAD_CHUNK_BYTES } from '@shared/types/host-ui-machine-channels/attachments'
import * as Effect from 'effect/Effect'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  hostHandle: vi.fn(),
  relayingHandle: vi.fn(),
  invokeHost: vi.fn(),
  broadcast: vi.fn(),
}))

class RelayedHostResult {
  readonly value: unknown
  constructor(value: unknown) {
    this.value = value
  }
}

vi.mock('../typed-ipc', () => ({
  hostHandle: mocks.hostHandle,
  relayingHandle: mocks.relayingHandle,
  RelayedHostResult,
}))
vi.mock('../../application/gui-session-command-router', () => ({
  invokeConfiguredHostUiRaw: mocks.invokeHost,
}))
vi.mock('../../utils/broadcast', () => ({ broadcastToWindows: mocks.broadcast }))

const PREPARED = { id: 'attachment-1', kind: 'image', name: 'paste.png' }

async function registerHandlers() {
  const { registerAttachmentHandlers } = await import('../attachments-handler')
  registerAttachmentHandlers()
}

function relayedImageHandler() {
  const call = mocks.relayingHandle.mock.calls.find(
    ([channel]) => channel === 'attachments:prepare-image-from-bytes',
  )
  const handler: unknown = call?.[1]
  if (typeof handler !== 'function') throw new Error('Expected the pasted image relay.')
  return (...args: unknown[]) =>
    Effect.runPromise(handler({}, ...args)).then((result: unknown) =>
      result instanceof RelayedHostResult ? result.value : result,
    )
}

function hostCalls() {
  return mocks.invokeHost.mock.calls.map(([channel, args]) => ({ channel, args }))
}

describe('the window relays attachments to the Session Host (ADR 0079)', () => {
  beforeEach(() => {
    mocks.hostHandle.mockReset()
    mocks.relayingHandle.mockReset()
    mocks.broadcast.mockReset()
    mocks.invokeHost.mockReset().mockResolvedValue({ handled: true, result: PREPARED })
  })

  it('answers no attachment channel itself', async () => {
    await registerHandlers()

    expect(mocks.hostHandle.mock.calls.map(([channel]) => channel)).toEqual([
      'attachments:prepare',
      'attachments:prepare-for-chat',
      'attachments:prepare-from-text',
      'attachments:discard',
    ])
    expect(mocks.relayingHandle.mock.calls.map(([channel]) => channel)).toEqual([
      'attachments:prepare-image-from-bytes',
    ])
  })

  it('sends a pasted image that fits one call as base64, in one call', async () => {
    await registerHandlers()
    const bytes = new Uint8Array([1, 2, 3])

    await expect(relayedImageHandler()(bytes, 'paste.png', 'image/png')).resolves.toEqual(PREPARED)

    expect(hostCalls()).toEqual([
      {
        channel: 'attachments:prepare-image-from-base64',
        args: [Buffer.from(bytes).toString('base64'), 'paste.png', 'image/png'],
      },
    ])
  })

  // One Local Session message holds less than the 100 MiB an image may be (ADR 0068).
  it('sends a larger image in parts, in order, and completes it with the last part', async () => {
    await registerHandlers()
    const bytes = new Uint8Array(ATTACHMENT_IMAGE_UPLOAD_CHUNK_BYTES * 2 + 3).fill(5)

    await relayedImageHandler()(bytes, 'large.png', 'image/png')

    const calls = hostCalls()
    const uploadId: unknown = calls[0]?.args[0]
    expect(calls.map(({ channel }) => channel)).toEqual([
      'attachments:begin-image-upload',
      'attachments:upload-image-chunk',
      'attachments:upload-image-chunk',
      'attachments:prepare-image-from-base64',
    ])
    expect(calls[0]?.args).toEqual([uploadId, bytes.byteLength])
    expect(calls[1]?.args.slice(0, 2)).toEqual([uploadId, 0])
    expect(calls[2]?.args.slice(0, 2)).toEqual([uploadId, ATTACHMENT_IMAGE_UPLOAD_CHUNK_BYTES])
    expect(calls[3]?.args).toEqual([
      Buffer.from([5, 5, 5]).toString('base64'),
      'large.png',
      'image/png',
      { uploadId, offset: ATTACHMENT_IMAGE_UPLOAD_CHUNK_BYTES * 2 },
    ])
  })

  // An image the quota cannot take crosses no part: the Host refuses it when the upload begins.
  it('sends no part of an image the Host refuses to begin, and says why', async () => {
    await registerHandlers()
    mocks.invokeHost.mockRejectedValueOnce(
      new Error(
        'Your unsent attachments have used up their space. Remove some from your drafts, or send them, to make room. OpenWaggle also clears an unsent attachment 24 hours after it was added.',
      ),
    )
    const bytes = new Uint8Array(ATTACHMENT_IMAGE_UPLOAD_CHUNK_BYTES + 1)

    await expect(relayedImageHandler()(bytes, 'large.png', 'image/png')).rejects.toThrow(
      'Your unsent attachments have used up their space. Remove some from your drafts, or send them, to make room. OpenWaggle also clears an unsent attachment 24 hours after it was added.',
    )
    expect(hostCalls().map(({ channel }) => channel)).toEqual(['attachments:begin-image-upload'])
  })

  it('refuses an image larger than the app reads in one piece before sending any of it', async () => {
    await registerHandlers()
    const bytes = new Uint8Array(ATTACHMENT.MAX_IMAGE_SIZE_BYTES + 1)

    await expect(relayedImageHandler()(bytes, 'huge.png', 'image/png')).rejects.toThrow(
      `Attachment exceeds ${String(ATTACHMENT.MAX_IMAGE_SIZE_BYTES / (BYTES_PER_KIBIBYTE * BYTES_PER_KIBIBYTE))} MB: huge.png`,
    )
    expect(mocks.invokeHost).not.toHaveBeenCalled()
  })

  it('refuses an image of a type the Host does not prepare before sending any of it', async () => {
    await registerHandlers()
    const bytes = new Uint8Array(ATTACHMENT_IMAGE_UPLOAD_CHUNK_BYTES * 2)

    await expect(relayedImageHandler()(bytes, 'notes.txt', 'text/plain')).rejects.toThrow(
      'Unsupported Session image type: text/plain',
    )
    expect(mocks.invokeHost).not.toHaveBeenCalled()
  })

  // A paste the Host would refuse never fills its inbound budget first.
  it('refuses a long paste larger than a text attachment before sending it', async () => {
    await registerHandlers()
    const options = mocks.hostHandle.mock.calls.find(
      ([channel]) => channel === 'attachments:prepare-from-text',
    )?.[1]
    const text = 'x'.repeat(ATTACHMENT.MAX_SIZE_BYTES + 1)

    expect(() => options.prepareRemoteArgs({}, text, 'operation-1')).toThrow(
      'Generated attachment exceeds 8 MB.',
    )
    expect(mocks.broadcast).not.toHaveBeenCalled()
  })

  it('says the window is not attached when no Session Host answers', async () => {
    await registerHandlers()
    mocks.invokeHost.mockResolvedValue({ handled: false })

    await expect(
      relayedImageHandler()(new Uint8Array([1]), 'paste.png', 'image/png'),
    ).rejects.toThrow('not attached to the Session Host')
  })

  // The Host writes a long paste in one piece, so the window reports the chip's progress.
  it('reports a long paste as started before the Host call and completed after it', async () => {
    await registerHandlers()
    const options = mocks.hostHandle.mock.calls.find(
      ([channel]) => channel === 'attachments:prepare-from-text',
    )?.[1]
    const text = 'x'.repeat(20)

    expect(options.prepareRemoteArgs({}, text, 'operation-1', 'Pasted Text 1.md')).toEqual([
      text,
      'operation-1',
      'Pasted Text 1.md',
    ])
    await Effect.runPromise(options.afterRemote(PREPARED, text, 'operation-1'))

    expect(mocks.broadcast.mock.calls).toEqual([
      [
        'attachments:prepare-from-text-progress',
        {
          operationId: 'operation-1',
          bytesWritten: 0,
          totalBytes: 20,
          progressPercent: 0,
          stage: 'writing',
        },
      ],
      [
        'attachments:prepare-from-text-progress',
        {
          operationId: 'operation-1',
          bytesWritten: 20,
          totalBytes: 20,
          progressPercent: 100,
          stage: 'completed',
        },
      ],
    ])
  })
})
