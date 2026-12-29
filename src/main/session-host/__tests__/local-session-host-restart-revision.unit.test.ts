import {
  decodeLocalSessionCommandPayload,
  decodeLocalSessionCommandPayloadForRevision,
} from '@shared/schemas/local-session-protocol'
import {
  LOCAL_SESSION_CURRENT_REVISION,
  LOCAL_SESSION_HOST_RESTART_REVISION,
  LOCAL_SESSION_REVISION_40_CAPABILITIES,
  LOCAL_SESSION_REVISION_41_CAPABILITIES,
  LOCAL_SESSION_SUPPORTED_REVISIONS,
} from '@shared/types/local-session-protocol-revisions'
import { fromAny, fromPartial } from '@total-typescript/shoehorn'
import { describe, expect, it, vi } from 'vitest'
import { executeLocalSessionCommand, supportedRevisionsForCommand } from '../local-session-client'
import {
  openLocalSessionConnection,
  writeLocalSessionFrame,
} from '../local-session-client-connection'
import { decodeLocalSessionCommandResponse } from '../local-session-client-response'
import { resolveLocalSessionHostPaths } from '../local-session-paths'

vi.mock('../local-session-client-connection', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../local-session-client-connection')>()),
  openLocalSessionConnection: vi.fn(),
  writeLocalSessionFrame: vi.fn(),
}))

const statusPayload = {
  contract: 'local-host-v1',
  request: { contractVersion: 1, operation: 'status' },
}
const restartPayload = {
  contract: 'local-host-v1',
  request: { contractVersion: 1, operation: 'stop', purpose: 'restart' },
}

const statusResponse = {
  contractVersion: 1,
  operation: 'status',
  hostInstanceId: 'host-1',
  processId: 4242,
  userLookup: 'failed',
  activeRuns: 2,
  runningActions: 1,
  draining: false,
}

function decodeResponse(response: unknown) {
  return decodeLocalSessionCommandResponse(
    { kind: 'response', requestId: 'status', payload: { contract: 'local-host-v1', response } },
    'status',
  )
}

/**
 * Revision 41 (ADR 0110): `local-host-v1` status and the restart stop. A revision-40 Host decodes
 * the request exactly and would reject both, so they go only to a revision-41 Host.
 */
describe('Local Session Host restart revision (41)', () => {
  it('is supported through the current revision and adds the restart capability from 41', () => {
    expect(LOCAL_SESSION_HOST_RESTART_REVISION).toBe(41)
    expect(LOCAL_SESSION_CURRENT_REVISION).toBe(43)
    expect(LOCAL_SESSION_SUPPORTED_REVISIONS).toEqual([43])
    expect(LOCAL_SESSION_REVISION_40_CAPABILITIES).not.toContain('host:restart-v1')
    expect(LOCAL_SESSION_REVISION_41_CAPABILITIES).toContain('host:restart-v1')
  })

  it.each([
    ['status', statusPayload],
    ['the restart stop', restartPayload],
  ])('sends %s only to a revision-41 or later Host', (_label, payload) => {
    const command = decodeLocalSessionCommandPayload(payload)
    expect(supportedRevisionsForCommand(command)).toEqual([43])
    expect(() => decodeLocalSessionCommandPayloadForRevision(command, 40)).toThrow(/revision 41/)
    expect(decodeLocalSessionCommandPayloadForRevision(command, 41)).toEqual(command)
  })

  it.each([
    ['status', statusPayload],
    ['the restart stop', restartPayload],
  ])('names what a revision-40 Host lacks before sending %s', async (_label, payload) => {
    vi.mocked(openLocalSessionConnection).mockResolvedValue(
      fromPartial({
        socket: { destroy: vi.fn() },
        reader: { next: vi.fn() },
        negotiation: fromAny({
          accepted: true,
          protocol: 'openwaggle-local-session',
          revision: 40,
          hostInstanceId: 'old-host',
          capabilities: LOCAL_SESSION_REVISION_40_CAPABILITIES,
        }),
      }),
    )
    await expect(
      executeLocalSessionCommand({
        paths: resolveLocalSessionHostPaths({ userDataRoot: '/test-profile' }),
        payload: decodeLocalSessionCommandPayload(payload),
        clientKind: 'cli',
        clientVersion: 'test',
        supportedRevisions: [40],
      }),
    ).rejects.toThrow(
      /^The connected Session Host does not support reporting its status or being restarted\.$/,
    )
    expect(writeLocalSessionFrame).not.toHaveBeenCalled()
  })

  it('keeps the plain and update stops at revision 19', () => {
    for (const purpose of [undefined, 'update'] as const) {
      const command = decodeLocalSessionCommandPayload({
        contract: 'local-host-v1',
        request: {
          contractVersion: 1,
          operation: 'stop',
          ...(purpose === undefined ? {} : { purpose }),
        },
      })
      expect(decodeLocalSessionCommandPayloadForRevision(command, 19)).toEqual(command)
    }
  })

  it('refuses another purpose and a status with fields', () => {
    expect(() =>
      decodeLocalSessionCommandPayload({
        contract: 'local-host-v1',
        request: { contractVersion: 1, operation: 'stop', purpose: 'kill' },
      }),
    ).toThrow()
    expect(() =>
      decodeLocalSessionCommandPayload({
        contract: 'local-host-v1',
        request: { contractVersion: 1, operation: 'status', purpose: 'restart' },
      }),
    ).toThrow()
  })

  it('decodes the status answer exactly', () => {
    expect(decodeResponse(statusResponse)).toEqual({
      contract: 'local-host-v1',
      response: statusResponse,
    })
    expect(decodeResponse({ ...statusResponse, activeRuns: null })).toMatchObject({
      response: { activeRuns: null },
    })
    expect(() => decodeResponse({ ...statusResponse, userLookup: 'maybe' })).toThrow()
    expect(() => decodeResponse({ ...statusResponse, stale: true })).toThrow()
    const { processId: _processId, ...withoutProcess } = statusResponse
    expect(() => decodeResponse(withoutProcess)).toThrow()
  })
})
