import { fromAny, fromPartial } from '@total-typescript/shoehorn'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { requiredHostUiRevision } from '../../../shared/schemas/local-session-command-revision'
import {
  decodeLocalSessionCommandPayload,
  decodeLocalSessionCommandPayloadForRevision,
} from '../../../shared/schemas/local-session-protocol'
import { HOST_UI_REVISION_39_REQUIRED_CHANNELS } from '../../../shared/types/host-ui-protocol'
import { HOST_UI_REVISION_39_EXTENSION_INSTALL_CHANNELS } from '../../../shared/types/host-ui-revision-39'
import { isHostUiExtensionInstallChannel } from '../../application/host-ui-extension-install-operations'
import {
  LOCAL_SESSION_CURRENT_REVISION,
  LOCAL_SESSION_REPORT_WAKE_REVISION,
  LOCAL_SESSION_REVISION_38_CAPABILITIES,
  LOCAL_SESSION_REVISION_39_CAPABILITIES,
  LOCAL_SESSION_SUPPORTED_REVISIONS,
} from '../../../shared/types/local-session-protocol-revisions'
import { executeLocalSessionCommand, supportedRevisionsForCommand } from '../local-session-client'
import {
  openLocalSessionConnection,
  writeLocalSessionFrame,
} from '../local-session-client-connection'
import { negotiateLocalSessionProtocol } from '../local-session-negotiation'
import { resolveLocalSessionHostPaths } from '../local-session-paths'

vi.mock('../local-session-client-connection', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../local-session-client-connection')>()),
  openLocalSessionConnection: vi.fn(),
  writeLocalSessionFrame: vi.fn(),
}))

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
 * Revision 38 shipped in beta.57 without sender-declared `wake` on `report` and without the
 * Hive panel's `sessions:wake-for-pending-reports` Host UI channel (ADR 0030 & ADR 0059
 * amendments). Both joined revision 39 (`sessions:report-wake-v1`) beside extension installs,
 * before 39 shipped.
 */
describe('Local Session report-wake revision (39)', () => {
  beforeEach(() => {
    vi.mocked(openLocalSessionConnection).mockReset()
    vi.mocked(writeLocalSessionFrame).mockReset()
  })

  it('is supported through the current Host revision, and advertises report wake from 39', () => {
    expect(LOCAL_SESSION_REPORT_WAKE_REVISION).toBe(39)
    expect(LOCAL_SESSION_CURRENT_REVISION).toBeGreaterThanOrEqual(39)
    expect(LOCAL_SESSION_SUPPORTED_REVISIONS).toEqual([LOCAL_SESSION_CURRENT_REVISION])
    expect(LOCAL_SESSION_REVISION_38_CAPABILITIES).not.toContain('sessions:report-wake-v1')
    expect(LOCAL_SESSION_REVISION_39_CAPABILITIES).toContain('sessions:report-wake-v1')
  })

  it('sends sessions:wake-for-pending-reports only to a revision-39 Host', () => {
    expect(HOST_UI_REVISION_39_REQUIRED_CHANNELS).toContain('sessions:wake-for-pending-reports')
    // The extension list also admits a local-machine caller without a profile; the wake must not.
    expect(HOST_UI_REVISION_39_EXTENSION_INSTALL_CHANNELS).not.toContain(
      'sessions:wake-for-pending-reports',
    )
    expect(isHostUiExtensionInstallChannel('sessions:wake-for-pending-reports')).toBe(false)
    const command = hostUi('sessions:wake-for-pending-reports', ['session-queen'])
    expect(supportedRevisionsForCommand(command)).toEqual([LOCAL_SESSION_CURRENT_REVISION])
    expect(() => decodeLocalSessionCommandPayloadForRevision(command, 38)).toThrow(/revision 39/)
    expect(decodeLocalSessionCommandPayloadForRevision(command, 39)).toEqual(command)
    expect(requiredHostUiRevision({ channel: 'sessions:wake-for-pending-reports', args: [] })).toBe(
      39,
    )
  })

  it('sends a report with wake set only to a revision-39 Host', () => {
    const command = decodeLocalSessionCommandPayload({
      contract: 'session-control-v2',
      request: {
        contractVersion: 2,
        requestId: 'req-report-wake',
        idempotencyKey: 'idem-report-wake',
        command: {
          operation: 'report',
          sessionId: 'session-worker',
          target: { type: 'upstream' },
          input: { text: 'CI on main is failing', requestReply: false, wake: true },
        },
      },
    })
    expect(supportedRevisionsForCommand(command)).toEqual([LOCAL_SESSION_CURRENT_REVISION])
    expect(() => decodeLocalSessionCommandPayloadForRevision(command, 38)).toThrow(/revision 39/)
    expect(decodeLocalSessionCommandPayloadForRevision(command, 39)).toEqual(command)
  })

  // Extension installs share revision 39, so the refusal text is picked by channel.
  it.each([
    [
      'sessions:wake-for-pending-reports',
      'The connected Session Host does not support waking a Session for pending reports.',
    ],
    [
      'extensions:list-installed',
      'The connected Session Host does not support installing extensions.',
    ],
  ] as const)('names what a revision-38 Host lacks before sending %s', async (channel, message) => {
    vi.mocked(openLocalSessionConnection).mockResolvedValue(
      fromPartial({
        socket: { destroy: vi.fn() },
        reader: { next: vi.fn() },
        negotiation: fromAny({
          accepted: true,
          protocol: 'openwaggle-local-session',
          revision: 38,
          hostInstanceId: 'old-host',
          capabilities: LOCAL_SESSION_REVISION_38_CAPABILITIES,
        }),
      }),
    )

    await expect(
      executeLocalSessionCommand({
        paths: resolveLocalSessionHostPaths({ userDataRoot: '/test-profile' }),
        payload: hostUi(channel),
        clientKind: 'gui',
        clientVersion: 'test',
        supportedRevisions: [38],
      }),
    ).rejects.toThrow(message)
    expect(writeLocalSessionFrame).not.toHaveBeenCalled()
  })

  it('refuses a revision-38 client at the handshake', () => {
    expect(
      negotiateLocalSessionProtocol(
        {
          protocol: 'openwaggle-local-session',
          supportedRevisions: [38],
          clientKind: 'gui',
          clientVersion: 'beta.57',
        },
        'host',
      ),
    ).toMatchObject({
      accepted: false,
      code: 'incompatible_protocol',
      supportedRevisions: [LOCAL_SESSION_CURRENT_REVISION],
    })
  })
})
