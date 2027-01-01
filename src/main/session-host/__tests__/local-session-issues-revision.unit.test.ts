import { describe, expect, it } from 'vitest'
import { requiredHostUiRevision } from '../../../shared/schemas/local-session-command-revision'
import {
  decodeLocalSessionCommandPayload,
  decodeLocalSessionCommandPayloadForRevision,
} from '../../../shared/schemas/local-session-protocol'
import { HOST_BACKED_GUI_CHANNELS } from '../../../shared/types/host-ui-protocol'
import { HOST_UI_REVISION_41_REQUIRED_CHANNELS } from '../../../shared/types/host-ui-revision-41'
import {
  HOST_UI_REVISION_42_READ_ONLY_CHANNELS,
  HOST_UI_REVISION_42_REQUIRED_CHANNELS,
} from '../../../shared/types/host-ui-revision-42'
import {
  LOCAL_SESSION_CURRENT_REVISION,
  LOCAL_SESSION_ISSUES_REVISION,
  LOCAL_SESSION_REVISION_41_CAPABILITIES,
  LOCAL_SESSION_REVISION_42_CAPABILITIES,
  LOCAL_SESSION_SUPPORTED_REVISIONS,
} from '../../../shared/types/local-session-protocol'
import { isReadOnlyHostUiInvocation } from '../../application/host-ui-read-only-invocation'
import { supportedRevisionsForCommand } from '../local-session-client'
import { negotiateLocalSessionProtocol } from '../local-session-negotiation'

function hostUi(channel: string, args: readonly unknown[] = []) {
  return decodeLocalSessionCommandPayload({
    contract: 'host-ui-v1',
    request: {
      contractVersion: 1,
      requestId: `request-${channel}`,
      channel,
      args: args.map((value) => ({ kind: 'value', value })),
    },
  })
}

describe('Local Session Issues revision (42)', () => {
  it('is supported through the current revision and adds host-ui:issues-v1', () => {
    expect(LOCAL_SESSION_ISSUES_REVISION).toBe(42)
    expect(LOCAL_SESSION_CURRENT_REVISION).toBe(44)
    expect(LOCAL_SESSION_SUPPORTED_REVISIONS).toEqual([44])
    expect(LOCAL_SESSION_REVISION_41_CAPABILITIES).not.toContain('host-ui:issues-v1')
    expect(LOCAL_SESSION_REVISION_42_CAPABILITIES).toContain('host-ui:issues-v1')
  })

  it('registers every revision-42 issue channel without mutating revision 41', () => {
    for (const channel of HOST_UI_REVISION_42_REQUIRED_CHANNELS) {
      expect(HOST_UI_REVISION_41_REQUIRED_CHANNELS).not.toContain(channel)
      expect(HOST_BACKED_GUI_CHANNELS).toContain(channel)
      expect(requiredHostUiRevision({ channel, args: [] })).toBe(42)
      const command = hostUi(channel)
      expect(supportedRevisionsForCommand(command)).toEqual([44])
      expect(() => decodeLocalSessionCommandPayloadForRevision(command, 41)).toThrow(/revision 42/)
      expect(decodeLocalSessionCommandPayloadForRevision(command, 42)).toEqual(command)
    }
  })

  it('marks read-only issue channels safe while draining and refuses revision-41 clients', () => {
    for (const channel of HOST_UI_REVISION_42_READ_ONLY_CHANNELS) {
      expect(isReadOnlyHostUiInvocation(channel, [])).toBe(true)
    }
    expect(isReadOnlyHostUiInvocation('issues:write', [])).toBe(false)
    expect(isReadOnlyHostUiInvocation('issues:create', [])).toBe(false)
    expect(
      negotiateLocalSessionProtocol(
        {
          protocol: 'openwaggle-local-session',
          supportedRevisions: [41],
          clientKind: 'gui',
          clientVersion: '1.0.0-beta.59',
        },
        'host',
      ),
    ).toMatchObject({ accepted: false, code: 'incompatible_protocol', supportedRevisions: [44] })
  })
})
