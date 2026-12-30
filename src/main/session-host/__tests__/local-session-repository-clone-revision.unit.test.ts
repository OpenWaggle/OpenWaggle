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
import { HOST_UI_REVISION_42_REQUIRED_CHANNELS } from '../../../shared/types/host-ui-revision-42'
import { HOST_UI_REVISION_43_REQUIRED_CHANNELS } from '../../../shared/types/host-ui-revision-43'
import {
  LOCAL_SESSION_CURRENT_REVISION,
  LOCAL_SESSION_REPOSITORY_CLONE_REVISION,
  LOCAL_SESSION_REVISION_42_CAPABILITIES,
  LOCAL_SESSION_REVISION_43_CAPABILITIES,
  LOCAL_SESSION_SUPPORTED_REVISIONS,
} from '../../../shared/types/local-session-protocol'
import {
  DESKTOP_ONLY_SESSIONLESS_HOST_EVENT_KINDS,
  isSessionlessHostEvent,
} from '../../../shared/types/session-host-event'
import { supportedRevisionsForCommand } from '../local-session-client'
import { decideSessionHostEvent } from '../local-session-event-validation'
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
 * Revision 43 adds repository cloning from OpenWaggle (#702 story 69). Revision 42 added Issues
 * without `change-requests:repository-clone`, without `lastCloneParentDirectory` in
 * `settings:update`, and without the desktop-only `repository-clone-progress` sessionless event.
 */
describe('Local Session repository clone revision (43)', () => {
  it('is the current revision, the only one supported, and advertises its capability', () => {
    expect(LOCAL_SESSION_REPOSITORY_CLONE_REVISION).toBe(43)
    expect(LOCAL_SESSION_CURRENT_REVISION).toBe(43)
    expect(LOCAL_SESSION_SUPPORTED_REVISIONS).toEqual([43])
    expect(LOCAL_SESSION_REVISION_42_CAPABILITIES).not.toContain('host-ui:repository-clone-v1')
    expect(LOCAL_SESSION_REVISION_43_CAPABILITIES).toContain('host-ui:repository-clone-v1')
  })

  it('keeps revision 42 untouched by revision 43 channels and capabilities', () => {
    expect(HOST_UI_REVISION_43_REQUIRED_CHANNELS).toEqual([
      'change-requests:repository-clone',
      'git:all-diff',
      'git:working-tree:mutate',
    ])
    for (const channel of HOST_UI_REVISION_43_REQUIRED_CHANNELS) {
      expect(HOST_UI_REVISION_42_REQUIRED_CHANNELS).not.toContain(channel)
      expect(HOST_BACKED_GUI_CHANNELS).toContain(channel)
    }
    expect(LOCAL_SESSION_REVISION_42_CAPABILITIES.at(-1)).toBe('host-ui:issues-v1')
  })

  it('sends change-requests:repository-clone only to a revision-43 Host', () => {
    const command = hostUi('change-requests:repository-clone', [
      { action: 'cancel', operationId: 'op-1' },
    ])

    expect(requiredHostUiRevision({ channel: 'change-requests:repository-clone', args: [] })).toBe(
      43,
    )
    expect(supportedRevisionsForCommand(command)).toEqual([43])
    expect(() => decodeLocalSessionCommandPayloadForRevision(command, 42)).toThrow(/revision 43/)
    expect(decodeLocalSessionCommandPayloadForRevision(command, 43)).toEqual(command)
  })

  it('sends settings:update with lastCloneParentDirectory only to a revision-43 Host', () => {
    const command = hostUi('settings:update', [{ lastCloneParentDirectory: '/work/projects' }])

    expect(requiredLocalSessionCommandRevision(command)).toBe(43)
    expect(supportedRevisionsForCommand(command)).toEqual([43])
    expect(() => decodeLocalSessionCommandPayloadForRevision(command, 42)).toThrow(/revision 43/)
    expect(decodeLocalSessionCommandPayloadForRevision(command, 43)).toEqual(command)
  })

  it('treats repository-clone-progress as a desktop-only sessionless event and validates it', () => {
    const payload = {
      kind: 'repository-clone-progress',
      progress: {
        operationId: 'clone-1',
        phase: 'receiving',
        percent: 42,
        message: 'Receiving objects: 42% (21/50)',
      },
    } as const

    expect(isSessionlessHostEvent(payload)).toBe(true)
    expect(DESKTOP_ONLY_SESSIONLESS_HOST_EVENT_KINDS).toContain('repository-clone-progress')
    expect(
      decideSessionHostEvent({
        cursor: { hostInstanceId: 'host-1', sequence: 1 },
        timestamp: 1_700_000_000_000,
        payload,
      }),
    ).toMatchObject({ action: 'relay', droppedUserMessage: false })
  })

  it('refuses a revision-42 client at the handshake', () => {
    expect(
      negotiateLocalSessionProtocol(
        {
          protocol: 'openwaggle-local-session',
          supportedRevisions: [42],
          clientKind: 'gui',
          clientVersion: '1.0.0-beta.60',
        },
        'host',
      ),
    ).toMatchObject({ accepted: false, code: 'incompatible_protocol', supportedRevisions: [43] })
  })
})
