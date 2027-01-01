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
import { HOST_UI_REVISION_43_REQUIRED_CHANNELS } from '../../../shared/types/host-ui-revision-43'
import { HOST_UI_REVISION_44_REQUIRED_CHANNELS } from '../../../shared/types/host-ui-revision-44'
import {
  LOCAL_SESSION_CURRENT_REVISION,
  LOCAL_SESSION_PROJECT_FAVORITES_REVISION,
  LOCAL_SESSION_REVISION_43_CAPABILITIES,
  LOCAL_SESSION_REVISION_44_CAPABILITIES,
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
 * Revision 44 adds Favorite projects and Project use (CONTEXT.md). Revision 43 added repository
 * cloning without `sessions:project-use` and without `favoriteProjects` or
 * `useGitHostProjectAvatars` in `settings:update`.
 */
describe('Local Session project favorites revision (44)', () => {
  it('is the current revision, the only one supported, and advertises its capability', () => {
    expect(LOCAL_SESSION_PROJECT_FAVORITES_REVISION).toBe(44)
    expect(LOCAL_SESSION_CURRENT_REVISION).toBe(44)
    expect(LOCAL_SESSION_SUPPORTED_REVISIONS).toEqual([44])
    expect(LOCAL_SESSION_REVISION_43_CAPABILITIES).not.toContain('host-ui:project-favorites-v1')
    expect(LOCAL_SESSION_REVISION_44_CAPABILITIES).toContain('host-ui:project-favorites-v1')
  })

  it('keeps revision 43 untouched by the Project use channel', () => {
    expect(HOST_UI_REVISION_44_REQUIRED_CHANNELS).toEqual(['sessions:project-use'])
    for (const channel of HOST_UI_REVISION_44_REQUIRED_CHANNELS) {
      expect(HOST_UI_REVISION_43_REQUIRED_CHANNELS).not.toContain(channel)
      expect(HOST_BACKED_GUI_CHANNELS).toContain(channel)
    }
    expect(LOCAL_SESSION_REVISION_43_CAPABILITIES.at(-1)).toBe('host-ui:repository-clone-v1')
  })

  it('sends sessions:project-use only to a revision-44 Host', () => {
    const command = hostUi('sessions:project-use')

    expect(requiredHostUiRevision({ channel: 'sessions:project-use', args: [] })).toBe(44)
    expect(supportedRevisionsForCommand(command)).toEqual([44])
    expect(() => decodeLocalSessionCommandPayloadForRevision(command, 43)).toThrow(/revision 44/)
    expect(decodeLocalSessionCommandPayloadForRevision(command, 44)).toEqual(command)
  })

  it.each([
    [{ favoriteProjects: ['/work/app'] }],
    [{ useGitHostProjectAvatars: false }],
    [{ favoriteProjects: [], lastCloneParentDirectory: '/work' }],
  ])('sends settings:update with %j only to a revision-44 Host', (patch) => {
    const command = hostUi('settings:update', [patch])

    expect(requiredLocalSessionCommandRevision(command)).toBe(44)
    expect(supportedRevisionsForCommand(command)).toEqual([44])
    expect(() => decodeLocalSessionCommandPayloadForRevision(command, 43)).toThrow(/revision 44/)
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
