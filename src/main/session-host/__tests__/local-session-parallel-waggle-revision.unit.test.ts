import { describe, expect, it } from 'vitest'
import {
  decodeLocalSessionCommandPayload,
  decodeLocalSessionCommandPayloadForRevision,
} from '../../../shared/schemas/local-session-protocol'
import {
  LOCAL_SESSION_REVISION_39_CAPABILITIES,
  LOCAL_SESSION_REVISION_40_CAPABILITIES,
} from '../../../shared/types/local-session-protocol-capabilities'
import { supportedRevisionsForCommand } from '../local-session-client'

const listCommand = {
  contract: 'parallel-waggle-v1',
  request: { contractVersion: 1, requestId: 'request-1', command: { operation: 'list' } },
}

describe('Parallel Waggle operations protocol revision (ADR 0105)', () => {
  it('sends the operations only to a revision-40 Host', () => {
    const command = decodeLocalSessionCommandPayload(listCommand)
    expect(supportedRevisionsForCommand(command)).toEqual([40])
    expect(() => decodeLocalSessionCommandPayloadForRevision(command, 39)).toThrow(/revision 40/)
    expect(decodeLocalSessionCommandPayloadForRevision(command, 40)).toEqual(command)
  })

  it('advertises the capability from revision 40', () => {
    expect(LOCAL_SESSION_REVISION_39_CAPABILITIES).not.toContain('sessions:parallel-waggle-v1')
    expect(LOCAL_SESSION_REVISION_40_CAPABILITIES).toContain('sessions:parallel-waggle-v1')
  })

  it('refuses a malformed command before it reaches the Host', () => {
    expect(() =>
      decodeLocalSessionCommandPayload({
        contract: 'parallel-waggle-v1',
        request: {
          contractVersion: 1,
          requestId: 'request-2',
          command: { operation: 'detach', groupId: 'group-1' },
        },
      }),
    ).toThrow()
  })
})
