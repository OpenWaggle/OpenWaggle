import { describe, expect, it } from 'vitest'
import { requiredHostUiRevision } from '../../../shared/schemas/local-session-command-revision'
import {
  decodeLocalSessionCommandPayload,
  decodeLocalSessionCommandPayloadForRevision,
} from '../../../shared/schemas/local-session-protocol'
import { HOST_BACKED_GUI_CHANNELS } from '../../../shared/types/host-ui-protocol'
import { HOST_UI_REVISION_43_REQUIRED_CHANNELS } from '../../../shared/types/host-ui-revision-43'
import { HOST_UI_REVISION_44_REQUIRED_CHANNELS } from '../../../shared/types/host-ui-revision-44'
import {
  HOST_UI_REVISION_47_READ_ONLY_CHANNELS,
  HOST_UI_REVISION_47_REQUIRED_CHANNELS,
} from '../../../shared/types/host-ui-machine-channels/git'
import {
  LOCAL_SESSION_CURRENT_REVISION,
  LOCAL_SESSION_GIT_REVIEW_REVISION,
  LOCAL_SESSION_REVISION_45_CAPABILITIES,
  LOCAL_SESSION_REVISION_47_CAPABILITIES,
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
 * Revision 43 shipped in v1.0.0-beta.61 without the review diff channels, and 44 and 45 (other
 * branches) and 46 (repository publishing) took the next numbers, so they need 47: an older Host has neither `git:all-diff` nor
 * `git:working-tree:mutate`.
 */
describe('Local Session Git review revision (47)', () => {
  it('is the current revision and adds host-ui:git-review-v1', () => {
    expect(LOCAL_SESSION_GIT_REVIEW_REVISION).toBe(47)
    expect(LOCAL_SESSION_CURRENT_REVISION).toBe(47)
    expect(LOCAL_SESSION_SUPPORTED_REVISIONS).toEqual([47])
    expect(LOCAL_SESSION_REVISION_45_CAPABILITIES).not.toContain('host-ui:git-review-v1')
    expect(LOCAL_SESSION_REVISION_47_CAPABILITIES).toContain('host-ui:git-review-v1')
  })

  it('keeps the review channels out of revisions 43 to 45', () => {
    expect(HOST_UI_REVISION_47_REQUIRED_CHANNELS).toEqual([
      'git:all-diff',
      'git:working-tree:mutate',
    ])
    expect(HOST_UI_REVISION_47_READ_ONLY_CHANNELS).toEqual(['git:all-diff'])
    for (const channel of HOST_UI_REVISION_47_REQUIRED_CHANNELS) {
      expect(HOST_UI_REVISION_43_REQUIRED_CHANNELS).not.toContain(channel)
      expect(HOST_UI_REVISION_44_REQUIRED_CHANNELS).not.toContain(channel)
      expect(HOST_BACKED_GUI_CHANNELS).toContain(channel)
    }
  })

  it.each(HOST_UI_REVISION_47_REQUIRED_CHANNELS)(
    'sends %s only to a revision-47 Host',
    (channel) => {
      const command = hostUi(channel)

      expect(requiredHostUiRevision({ channel, args: [] })).toBe(47)
      expect(supportedRevisionsForCommand(command)).toEqual([47])
      expect(() => decodeLocalSessionCommandPayloadForRevision(command, 45)).toThrow(/revision 47/)
      expect(() => decodeLocalSessionCommandPayloadForRevision(command, 46)).toThrow(/revision 47/)
      expect(decodeLocalSessionCommandPayloadForRevision(command, 47)).toEqual(command)
    },
  )

  it('replays only the diff read after an ambiguous failure', () => {
    expect(isReadOnlyHostUiInvocation('git:all-diff', [])).toBe(true)
    expect(isReadOnlyHostUiInvocation('git:working-tree:mutate', [])).toBe(false)
  })

  it('refuses a revision-45 client at the handshake', () => {
    expect(
      negotiateLocalSessionProtocol(
        {
          protocol: 'openwaggle-local-session',
          supportedRevisions: [45],
          clientKind: 'gui',
          clientVersion: 'main-before-47',
        },
        'host',
      ),
    ).toMatchObject({ accepted: false, code: 'incompatible_protocol', supportedRevisions: [47] })
  })
})
