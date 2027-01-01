import { describe, expect, it } from 'vitest'
import {
  requiredHostUiRevision,
  requiredLocalSessionCommandRevision,
} from '../../../shared/schemas/local-session-command-revision'
import {
  decodeLocalSessionCommandPayload,
  decodeLocalSessionCommandPayloadForRevision,
} from '../../../shared/schemas/local-session-protocol'
import { HOST_BACKED_GUI_CHANNELS } from '../../../shared/types/host-ui-protocol'
import { HOST_UI_REVISION_46_REQUIRED_CHANNELS } from '../../../shared/types/host-ui-revision-46'
import {
  LOCAL_SESSION_CURRENT_REVISION,
  LOCAL_SESSION_REPOSITORY_PUBLISH_REVISION,
  LOCAL_SESSION_REVISION_45_CAPABILITIES,
  LOCAL_SESSION_REVISION_46_CAPABILITIES,
  LOCAL_SESSION_SUPPORTED_REVISIONS,
} from '../../../shared/types/local-session-protocol'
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
 * Revision 46 adds publishing a local repository to a connected host (#702 story 68). Revision 45
 * added background repository cloning without `source-control:repository-publish`.
 */
describe('Local Session repository publish revision (46)', () => {
  it('is the current revision, the only one supported, and advertises its capability', () => {
    expect(LOCAL_SESSION_REPOSITORY_PUBLISH_REVISION).toBe(46)
    expect(LOCAL_SESSION_CURRENT_REVISION).toBe(46)
    expect(LOCAL_SESSION_SUPPORTED_REVISIONS).toEqual([46])
    expect(LOCAL_SESSION_REVISION_45_CAPABILITIES).not.toContain('host-ui:repository-publish-v1')
    expect(LOCAL_SESSION_REVISION_46_CAPABILITIES.at(-1)).toBe('host-ui:repository-publish-v1')
  })

  it('keeps revision 45 untouched by repository publish channels and capabilities', () => {
    expect(HOST_UI_REVISION_46_REQUIRED_CHANNELS).toEqual(['source-control:repository-publish'])
    for (const channel of HOST_UI_REVISION_46_REQUIRED_CHANNELS) {
      expect(HOST_BACKED_GUI_CHANNELS).toContain(channel)
    }
    expect(LOCAL_SESSION_REVISION_45_CAPABILITIES.at(-1)).toBe(
      'host-ui:repository-clone-background-v1',
    )
  })

  it('sends source-control:repository-publish only to a revision-46 Host', () => {
    const command = hostUi('source-control:repository-publish', [
      { action: 'inspect', projectPath: '/work/widgets' },
    ])

    expect(requiredHostUiRevision({ channel: 'source-control:repository-publish', args: [] })).toBe(
      46,
    )
    expect(requiredLocalSessionCommandRevision(command)).toBe(46)
    expect(supportedRevisionsForCommand(command)).toEqual([46])
    expect(() => decodeLocalSessionCommandPayloadForRevision(command, 45)).toThrow(/revision 46/)
    expect(decodeLocalSessionCommandPayloadForRevision(command, 46)).toEqual(command)
  })

  it('refuses a revision-45 client at the handshake', () => {
    expect(
      negotiateLocalSessionProtocol(
        {
          protocol: 'openwaggle-local-session',
          supportedRevisions: [45],
          clientKind: 'gui',
          clientVersion: '1.0.0-beta.62',
        },
        'host',
      ),
    ).toMatchObject({ accepted: false, code: 'incompatible_protocol', supportedRevisions: [46] })
  })
})
