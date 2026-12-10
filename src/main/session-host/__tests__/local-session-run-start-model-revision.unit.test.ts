import { fromAny, fromPartial } from '@total-typescript/shoehorn'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  decodeLocalSessionCommandPayload,
  decodeLocalSessionCommandPayloadForRevision,
} from '../../../shared/schemas/local-session-protocol'
import {
  LOCAL_SESSION_REVISION_33_CAPABILITIES,
  LOCAL_SESSION_REVISION_34_CAPABILITIES,
} from '../../../shared/types/local-session-protocol-revisions'
import { executeLocalSessionCommand, supportedRevisionsForCommand } from '../local-session-client'
import {
  openLocalSessionConnection,
  writeLocalSessionFrame,
} from '../local-session-client-connection'
import { resolveLocalSessionHostPaths } from '../local-session-paths'

vi.mock('../local-session-client-connection', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../local-session-client-connection')>()),
  openLocalSessionConnection: vi.fn(),
  writeLocalSessionFrame: vi.fn(),
}))

function runStart(operation: 'message' | 'start', modelId?: string) {
  return decodeLocalSessionCommandPayload({
    contract: 'session-control-v2',
    request: {
      contractVersion: 2,
      requestId: `request-${operation}`,
      idempotencyKey: `idempotency-${operation}`,
      command: {
        operation,
        sessionId: 'session-worker',
        input: {
          text: 'Try again.',
          attachmentIds: [],
          ...(modelId === undefined ? {} : { modelId }),
        },
      },
    },
  })
}

describe('Local Session revision 34: a message or start that sets the Session model', () => {
  beforeEach(() => vi.clearAllMocks())

  it.each(['message', 'start'] as const)(
    'sends a %s that names a model only to revision 34 or later',
    (operation) => {
      const payload = runStart(operation, 'openai/gpt-5.4')
      expect(supportedRevisionsForCommand(payload)).toEqual([36])
      expect(() => decodeLocalSessionCommandPayloadForRevision(payload, 33)).toThrow(/revision 34/)
      expect(decodeLocalSessionCommandPayloadForRevision(payload, 34)).toEqual(payload)
      // Machine work took revision 35 (ADR 0079); the run-start model stays at 34.
      expect(decodeLocalSessionCommandPayloadForRevision(payload, 35)).toEqual(payload)
      // Without a model the command needs no newer Host than before.
      expect(decodeLocalSessionCommandPayloadForRevision(runStart(operation), 33)).toEqual(
        runStart(operation),
      )
    },
  )

  it('never sends the model to a Host that negotiated revision 33', async () => {
    const destroy = vi.fn()
    vi.mocked(openLocalSessionConnection).mockResolvedValue(
      fromPartial({
        socket: { destroy },
        reader: { next: vi.fn() },
        negotiation: fromAny({
          accepted: true,
          protocol: 'openwaggle-local-session',
          revision: 33,
          hostInstanceId: 'old-host',
          capabilities: LOCAL_SESSION_REVISION_33_CAPABILITIES,
        }),
      }),
    )

    await expect(
      executeLocalSessionCommand({
        paths: resolveLocalSessionHostPaths({ userDataRoot: '/test-profile' }),
        payload: runStart('start', 'openai/gpt-5.4'),
        clientKind: 'cli',
        clientVersion: 'test',
        supportedRevisions: [33],
      }),
    ).rejects.toThrow(
      "The connected Session Host does not support changing a Session's model from a message or start.",
    )
    expect(writeLocalSessionFrame).not.toHaveBeenCalled()
    expect(destroy).toHaveBeenCalledOnce()
  })

  it('advertises the capability from revision 34', () => {
    expect(LOCAL_SESSION_REVISION_33_CAPABILITIES).not.toContain('sessions:run-start-model-v1')
    expect(LOCAL_SESSION_REVISION_34_CAPABILITIES).toContain('sessions:run-start-model-v1')
  })
})
