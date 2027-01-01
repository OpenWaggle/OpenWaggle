import { describe, expect, it } from 'vitest'
import { requiredHostUiRevision } from '../../../shared/schemas/local-session-command-revision'
import {
  decodeLocalSessionCommandPayload,
  decodeLocalSessionCommandPayloadForRevision,
} from '../../../shared/schemas/local-session-protocol'
import { HOST_BACKED_GUI_CHANNELS } from '../../../shared/types/host-ui-protocol'
import { HOST_UI_REVISION_43_REQUIRED_CHANNELS } from '../../../shared/types/host-ui-revision-43'
import {
  HOST_UI_REVISION_44_READ_ONLY_CHANNELS,
  HOST_UI_REVISION_44_REQUIRED_CHANNELS,
} from '../../../shared/types/host-ui-revision-44'
import {
  LOCAL_SESSION_CURRENT_REVISION,
  LOCAL_SESSION_GIT_REVIEW_REVISION,
  LOCAL_SESSION_REVISION_43_CAPABILITIES,
  LOCAL_SESSION_REVISION_44_CAPABILITIES,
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

/*
 * Revision 43 shipped in v1.0.0-beta.61 without the review diff channels, so they need 44: a
 * revision-43 Host has neither `git:all-diff` nor `git:working-tree:mutate`.
 */
describe('Local Session Git review revision (44)', () => {
  it('is the current revision and adds host-ui:git-review-v1', () => {
    expect(LOCAL_SESSION_GIT_REVIEW_REVISION).toBe(44)
    expect(LOCAL_SESSION_CURRENT_REVISION).toBe(44)
    expect(LOCAL_SESSION_SUPPORTED_REVISIONS).toEqual([44])
    expect(LOCAL_SESSION_REVISION_43_CAPABILITIES).not.toContain('host-ui:git-review-v1')
    expect(LOCAL_SESSION_REVISION_44_CAPABILITIES).toContain('host-ui:git-review-v1')
  })

  it('keeps the review channels out of revision 43', () => {
    expect(HOST_UI_REVISION_44_REQUIRED_CHANNELS).toEqual([
      'git:all-diff',
      'git:working-tree:mutate',
    ])
    expect(HOST_UI_REVISION_44_READ_ONLY_CHANNELS).toEqual(['git:all-diff'])
    for (const channel of HOST_UI_REVISION_44_REQUIRED_CHANNELS) {
      expect(HOST_UI_REVISION_43_REQUIRED_CHANNELS).not.toContain(channel)
      expect(HOST_BACKED_GUI_CHANNELS).toContain(channel)
    }
  })

  it.each(HOST_UI_REVISION_44_REQUIRED_CHANNELS)(
    'sends %s only to a revision-44 Host',
    (channel) => {
      const command = hostUi(channel)

      expect(requiredHostUiRevision({ channel, args: [] })).toBe(44)
      expect(supportedRevisionsForCommand(command)).toEqual([44])
      expect(() => decodeLocalSessionCommandPayloadForRevision(command, 43)).toThrow(/revision 44/)
      expect(decodeLocalSessionCommandPayloadForRevision(command, 44)).toEqual(command)
    },
  )

  it('replays only the diff read after an ambiguous failure', () => {
    expect(isReadOnlyHostUiInvocation('git:all-diff', [])).toBe(true)
    expect(isReadOnlyHostUiInvocation('git:working-tree:mutate', [])).toBe(false)
  })

  it('refuses a revision-43 client at the handshake', () => {
    expect(
      negotiateLocalSessionProtocol(
        {
          protocol: 'openwaggle-local-session',
          supportedRevisions: [43],
          clientKind: 'gui',
          clientVersion: '1.0.0-beta.61',
        },
        'host',
      ),
    ).toMatchObject({ accepted: false, code: 'incompatible_protocol', supportedRevisions: [44] })
  })
})
