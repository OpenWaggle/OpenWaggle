import { decodeSessionControlMutationOutcome } from '@shared/schemas/session-control'
import {
  LOCAL_SESSION_REFUSAL_MESSAGES_REVISION,
  LOCAL_SESSION_REVISION_35_CAPABILITIES,
  LOCAL_SESSION_REVISION_36_CAPABILITIES,
} from '@shared/types/local-session-protocol-revisions'
import { describe, expect, it } from 'vitest'
import { negotiateLocalSessionProtocol } from '../local-session-negotiation'

const REJECTED = {
  operation: 'handoff',
  effect: 'rejected',
  sessionId: 'session-1',
  code: 'workspace_submodule_refused',
  kind: 'conflict',
} as const

/*
 * A rejected outcome may say why in a sentence for the person. Clients decode outcomes exactly,
 * so a revision-35 client would fail on the field: it takes revision 36, and the Host refuses the
 * older client at the handshake instead of mid-command.
 */
describe('Local Session refusal messages (revision 36)', () => {
  it('advertises refusal messages from revision 36', () => {
    expect(LOCAL_SESSION_REFUSAL_MESSAGES_REVISION).toBe(36)
    expect(LOCAL_SESSION_REVISION_35_CAPABILITIES).not.toContain('sessions:refusal-messages-v1')
    expect(LOCAL_SESSION_REVISION_36_CAPABILITIES).toContain('sessions:refusal-messages-v1')
  })

  it('decodes a rejected outcome with or without its sentence', () => {
    const message = 'Submodule lib has uncommitted changes of its own in the target Workspace.'
    expect(decodeSessionControlMutationOutcome(REJECTED)).toEqual(REJECTED)
    expect(decodeSessionControlMutationOutcome({ ...REJECTED, message })).toEqual({
      ...REJECTED,
      message,
    })
    expect(() => decodeSessionControlMutationOutcome({ ...REJECTED, message: 7 })).toThrow()
  })

  it('refuses a revision-35 client at the handshake', () => {
    expect(
      negotiateLocalSessionProtocol(
        {
          protocol: 'openwaggle-local-session',
          supportedRevisions: [35],
          clientKind: 'cli',
          clientVersion: '1.0.0-beta.54',
        },
        'host',
      ),
    ).toMatchObject({ accepted: false, code: 'incompatible_protocol', supportedRevisions: [36] })
  })
})
