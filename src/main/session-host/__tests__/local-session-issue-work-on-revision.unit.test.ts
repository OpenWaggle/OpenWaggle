import { describe, expect, it } from 'vitest'
import { requiredHostUiRevision } from '../../../shared/schemas/local-session-command-revision'
import {
  decodeLocalSessionCommandPayload,
  decodeLocalSessionCommandPayloadForRevision,
} from '../../../shared/schemas/local-session-protocol'
import { HOST_BACKED_GUI_CHANNELS } from '../../../shared/types/host-ui-protocol'
import { HOST_UI_REVISION_42_REQUIRED_CHANNELS } from '../../../shared/types/host-ui-revision-42'
import {
  HOST_UI_REVISION_48_REQUIRED_CHANNELS,
  LOCAL_SESSION_ISSUE_WORK_ON_REVISION,
} from '../../../shared/types/host-ui-revision-48'
import {
  LOCAL_SESSION_CURRENT_REVISION,
  LOCAL_SESSION_REVISION_47_CAPABILITIES,
  LOCAL_SESSION_REVISION_48_CAPABILITIES,
  LOCAL_SESSION_SUPPORTED_REVISIONS,
} from '../../../shared/types/local-session-protocol'
import { isReadOnlyHostUiInvocation } from '../../application/host-ui-read-only-invocation'
import { supportedRevisionsForCommand } from '../local-session-client'
import { negotiateLocalSessionProtocol } from '../local-session-negotiation'

function hostUi(channel: string, args: readonly unknown[]) {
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

const TARGET = { url: 'https://gitlab.example.test/acme/widgets/-/issues/12' }

/*
 * "Work on this" for an issue is a channel of its own, so a revision-47 Host, which decodes Host UI
 * channel names strictly, would refuse it: it needs revision 48.
 */
describe('Local Session issue Work on this revision (48)', () => {
  it('is the current revision and adds host-ui:issue-work-on-v1', () => {
    expect(LOCAL_SESSION_ISSUE_WORK_ON_REVISION).toBe(48)
    expect(LOCAL_SESSION_CURRENT_REVISION).toBe(48)
    expect(LOCAL_SESSION_SUPPORTED_REVISIONS).toEqual([48])
    expect(LOCAL_SESSION_REVISION_47_CAPABILITIES).not.toContain('host-ui:issue-work-on-v1')
    expect(LOCAL_SESSION_REVISION_48_CAPABILITIES.at(-1)).toBe('host-ui:issue-work-on-v1')
  })

  it('adds one channel outside revision 42, and the Host routes it', () => {
    expect(HOST_UI_REVISION_48_REQUIRED_CHANNELS).toEqual(['issues:work-on'])
    expect(HOST_UI_REVISION_42_REQUIRED_CHANNELS).not.toContain('issues:work-on')
    expect(HOST_BACKED_GUI_CHANNELS).toContain('issues:work-on')
  })

  it('sends issues:work-on only to a revision-48 Host', () => {
    const command = hostUi('issues:work-on', [TARGET])

    expect(requiredHostUiRevision({ channel: 'issues:work-on', args: [] })).toBe(48)
    expect(supportedRevisionsForCommand(command)).toEqual([48])
    expect(() => decodeLocalSessionCommandPayloadForRevision(command, 47)).toThrow(/revision 48/)
    expect(() => decodeLocalSessionCommandPayloadForRevision(command, 42)).toThrow(/revision 48/)
    expect(decodeLocalSessionCommandPayloadForRevision(command, 48)).toEqual(command)
  })

  it('never replays it after an ambiguous failure: it starts a Session', () => {
    expect(isReadOnlyHostUiInvocation('issues:work-on', [TARGET])).toBe(false)
  })

  it('refuses a revision-47 client at the handshake', () => {
    expect(
      negotiateLocalSessionProtocol(
        {
          protocol: 'openwaggle-local-session',
          supportedRevisions: [47],
          clientKind: 'gui',
          clientVersion: 'main-before-48',
        },
        'host',
      ),
    ).toMatchObject({ accepted: false, code: 'incompatible_protocol', supportedRevisions: [48] })
  })
})
