import type { AgentSendPayload, Message } from '@shared/types/agent'
import { MessageId, SessionId } from '@shared/types/brand'
import * as Effect from 'effect/Effect'
import { describe, expect, it } from 'vitest'
import type { UpsertSessionResourceInput } from '../../ports/session-resource-repository'
import { captureProjectedSessionResources } from '../session-resource-backfill'
import { captureAttachment } from '../session-resource-capture'
import { capturedResource, sessionResourceTestLayer } from './session-resource-capture.fixtures'

const SESSION_ID = SessionId('session-1')
const MIB = 1024 * 1024
const DOCUMENT_LIMIT_BYTES = 8 * MIB
const IMAGE_LIMIT_BYTES = 25 * MIB

type Attachment = AgentSendPayload['attachments'][number]
type LayerOptions = Parameters<typeof sessionResourceTestLayer>[1]

function attachmentOf(kind: 'image' | 'pdf', sizeBytes: number, id = 'attachment-1') {
  const name = kind === 'image' ? `${id}.png` : `${id}.pdf`
  return {
    id,
    kind,
    name,
    path: `/input/${name}`,
    mimeType: kind === 'image' ? 'image/png' : 'application/pdf',
    sizeBytes,
    extractedText: '',
  } satisfies Attachment
}

function userMessage(attachments: readonly Attachment[]) {
  return {
    id: MessageId('user-message'),
    role: 'user',
    parts: attachments.map((attachment) => ({ type: 'attachment' as const, attachment })),
    createdAt: 1000,
  } satisfies Message
}

async function backfill(
  message: Message,
  options: LayerOptions = {},
  retryUnavailableResourceId?: string,
) {
  const upserts: UpsertSessionResourceInput[] = []
  const result = await Effect.runPromise(
    captureProjectedSessionResources({
      sessionId: SESSION_ID,
      messages: [message],
      ...(retryUnavailableResourceId === undefined ? {} : { retryUnavailableResourceId }),
    }).pipe(Effect.provide(sessionResourceTestLayer(upserts, options))),
  )
  return { result, upserts }
}

/** The row a first pass leaves behind for the message's only attachment. */
async function catalogedResource(message: Message, options: LayerOptions = {}) {
  const row = (await backfill(message, options)).upserts.at(0)
  if (!row) throw new Error('Expected a cataloged attachment.')
  return capturedResource(row)
}

// Images used to share the 8 MiB document limit, so a larger one never got a preview (#496).
describe('session resource attachment size limits', () => {
  it.each([
    { kind: 'image', sizeBytes: DOCUMENT_LIMIT_BYTES + 1, available: true },
    { kind: 'image', sizeBytes: IMAGE_LIMIT_BYTES, available: true },
    { kind: 'image', sizeBytes: IMAGE_LIMIT_BYTES + 1, available: false },
    { kind: 'pdf', sizeBytes: DOCUMENT_LIMIT_BYTES, available: true },
    { kind: 'pdf', sizeBytes: DOCUMENT_LIMIT_BYTES + 1, available: false },
  ] as const)(
    'captures a $sizeBytes byte $kind attachment as available: $available',
    async ({ kind, sizeBytes, available }) => {
      const upserts: UpsertSessionResourceInput[] = []

      await Effect.runPromise(
        captureAttachment({
          sessionId: SESSION_ID,
          runId: 'run-1',
          attachment: attachmentOf(kind, sizeBytes),
          index: 0,
          nodeId: 'user-message',
          createdAt: 1000,
        }).pipe(Effect.provide(sessionResourceTestLayer(upserts))),
      )

      expect(upserts).toEqual([
        expect.objectContaining({
          available,
          kind: kind === 'image' && available ? 'image' : 'file',
        }),
      ])
    },
  )

  it.each([
    { kind: 'image', recovered: [{ available: true, kind: 'image' }] },
    { kind: 'pdf', recovered: [] },
  ] as const)(
    'retries an unavailable $kind attachment over the document limit',
    async ({ kind, recovered }) => {
      const message = userMessage([attachmentOf(kind, DOCUMENT_LIMIT_BYTES + 1)])
      const unavailable = await catalogedResource(message, { storeFileFails: true })
      expect(unavailable.available).toBe(false)

      const retry = await backfill(
        message,
        { listedResources: [unavailable], existingResource: unavailable },
        unavailable.id,
      )

      expect(retry.upserts).toEqual(
        recovered.map((fields) => expect.objectContaining({ ...fields, id: unavailable.id })),
      )
    },
  )

  it('repairs the lost copy of an image over the document limit', async () => {
    const message = userMessage([attachmentOf('image', DOCUMENT_LIMIT_BYTES + 1)])
    const cataloged = await catalogedResource(message)
    expect(cataloged.available).toBe(true)

    const repair = await backfill(message, {
      listedResources: [cataloged],
      existingResource: cataloged,
      managedReadFails: true,
    })

    expect(repair.upserts).toEqual([expect.objectContaining({ id: cataloged.id, available: true })])
  })

  it('reaches the largest image on the next pass when a smaller attachment came first', async () => {
    const message = userMessage([
      attachmentOf('pdf', 1, 'small'),
      attachmentOf('image', IMAGE_LIMIT_BYTES, 'largest'),
    ])

    const first = await backfill(message)
    expect(first.upserts.map(({ title }) => title)).toEqual(['small.pdf'])
    expect(first.result.fullyProjected).toBe(false)

    const second = await backfill(message, { listedResources: first.upserts.map(capturedResource) })
    expect(second.upserts).toEqual([
      expect.objectContaining({ title: 'largest.png', kind: 'image', available: true }),
    ])
    expect(second.result.fullyProjected).toBe(true)
  })
})
