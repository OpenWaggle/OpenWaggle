import { describe, expect, it } from 'vitest'
import {
  requiredHostUiRevision,
  requiredLocalSessionCommandRevision,
} from '../../../shared/schemas/local-session-command-revision'
import {
  decodeLocalSessionCommandPayload,
  decodeLocalSessionCommandPayloadForRevision,
} from '../../../shared/schemas/local-session-protocol'
import { HOST_UI_REVISION_43_REQUIRED_CHANNELS } from '../../../shared/types/host-ui-revision-43'
import { HOST_UI_REVISION_45_REPOSITORY_CLONE_ACTIONS } from '../../../shared/types/host-ui-revision-45'
import {
  LOCAL_SESSION_BACKGROUND_CLONE_REVISION,
  LOCAL_SESSION_CURRENT_REVISION,
  LOCAL_SESSION_REVISION_43_CAPABILITIES,
  LOCAL_SESSION_REVISION_45_CAPABILITIES,
  LOCAL_SESSION_SUPPORTED_REVISIONS,
} from '../../../shared/types/local-session-protocol'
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

describe('Local Session background repository clone revision (45)', () => {
  it('is the current revision, the only one supported, and advertises its capability', () => {
    expect(LOCAL_SESSION_BACKGROUND_CLONE_REVISION).toBe(45)
    expect(LOCAL_SESSION_CURRENT_REVISION).toBe(46)
    expect(LOCAL_SESSION_SUPPORTED_REVISIONS).toEqual([46])
    expect(LOCAL_SESSION_REVISION_43_CAPABILITIES).not.toContain(
      'host-ui:repository-clone-background-v1',
    )
    expect(LOCAL_SESSION_REVISION_45_CAPABILITIES).toContain(
      'host-ui:repository-clone-background-v1',
    )
  })

  it('keeps revision 43 channels untouched while gating rev-45 clone actions to revision 45', () => {
    expect(HOST_UI_REVISION_43_REQUIRED_CHANNELS).toEqual(['change-requests:repository-clone'])
    for (const action of HOST_UI_REVISION_45_REPOSITORY_CLONE_ACTIONS) {
      const command = hostUi('change-requests:repository-clone', [{ action }])
      expect(requiredLocalSessionCommandRevision(command)).toBe(45)
      expect(
        requiredHostUiRevision({
          channel: 'change-requests:repository-clone',
          args: [{ kind: 'value', value: { action } }],
        }),
      ).toBe(45)
      expect(supportedRevisionsForCommand(command)).toEqual([46])
      expect(() => decodeLocalSessionCommandPayloadForRevision(command, 43)).toThrow(/revision 45/)
      expect(decodeLocalSessionCommandPayloadForRevision(command, 45)).toEqual(command)
    }
  })

  it.each(['done', 'failed', 'cancelled'] as const)(
    'validates terminal phase %s and background snapshot on repository-clone-progress',
    (phase) => {
      const payload = {
        kind: 'repository-clone-progress',
        progress: {
          operationId: 'clone-bg-1',
          phase,
          percent: phase === 'done' ? 100 : null,
          message: phase === 'done' ? 'Repository cloned.' : 'Stopped.',
          snapshot: {
            cloneId: 'clone-bg-1',
            displayName: 'acme/widgets',
            remoteUrl: 'https://github.com/acme/widgets.git',
            destinationPath: '/work/projects/widgets',
            parentDirectory: '/work/projects',
            folderName: 'widgets',
            repository: {
              provider: 'github',
              host: 'github.com',
              owner: 'acme',
              repository: 'widgets',
            },
            phase,
            percent: phase === 'done' ? 100 : null,
            message: phase === 'done' ? 'Repository cloned.' : 'Stopped.',
            stalled: false,
            error: phase === 'failed' ? 'Network error' : null,
            errorCode: phase === 'failed' ? 'network' : phase === 'cancelled' ? 'cancelled' : null,
            projectPath: phase === 'done' ? '/work/projects/widgets' : null,
            startedAt: 1_700_000_000_000,
            endedAt: 1_700_000_005_000,
            sequence: 3,
          },
        },
      } as const

      expect(
        decideSessionHostEvent({
          cursor: { hostInstanceId: 'host-1', sequence: 10 },
          timestamp: 1_700_000_005_000,
          payload,
        }),
      ).toMatchObject({ action: 'relay', droppedUserMessage: false })
    },
  )

  it.each([[43], [44]])('refuses a revision-%i client at the handshake', (revision) => {
    expect(
      negotiateLocalSessionProtocol(
        {
          protocol: 'openwaggle-local-session',
          supportedRevisions: [revision],
          clientKind: 'gui',
          clientVersion: revision === 43 ? '1.0.0-beta.61' : 'main-before-45',
        },
        'host',
      ),
    ).toMatchObject({ accepted: false, code: 'incompatible_protocol', supportedRevisions: [46] })
  })

  it('sends a revision-45 clone action to no revision-44 Host', () => {
    for (const action of HOST_UI_REVISION_45_REPOSITORY_CLONE_ACTIONS) {
      const command = hostUi('change-requests:repository-clone', [{ action }])
      expect(() => decodeLocalSessionCommandPayloadForRevision(command, 44)).toThrow(/revision 45/)
    }
  })
})
