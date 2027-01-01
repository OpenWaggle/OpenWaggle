import { fromAny, fromPartial } from '@total-typescript/shoehorn'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { requiredHostUiRevision } from '../../../shared/schemas/local-session-command-revision'
import {
  decodeLocalSessionCommandPayload,
  decodeLocalSessionCommandPayloadForRevision,
} from '../../../shared/schemas/local-session-protocol'
import { HOST_UI_REVISION_38_REQUIRED_CHANNELS } from '../../../shared/types/host-ui-protocol'
import {
  LOCAL_SESSION_CURRENT_REVISION,
  LOCAL_SESSION_KEPT_WORKTREES_REVISION,
  LOCAL_SESSION_REVISION_37_CAPABILITIES,
  LOCAL_SESSION_REVISION_38_CAPABILITIES,
  LOCAL_SESSION_SUPPORTED_REVISIONS,
} from '../../../shared/types/local-session-protocol-revisions'
import { DESKTOP_ONLY_SESSIONLESS_HOST_EVENT_KINDS } from '../../../shared/types/session-host-event'
import { executeLocalSessionCommand, supportedRevisionsForCommand } from '../local-session-client'
import {
  openLocalSessionConnection,
  writeLocalSessionFrame,
} from '../local-session-client-connection'
import { isAdmittedWhileDraining } from '../local-session-drain-admission'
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
 * Revision 37 shipped in beta.56 without the worktrees a Session deletion kept because the
 * Session's project folder no longer exists (#634). A revision-37 Host does not know their
 * channels, and a revision-37 desktop app decodes sessionless events exactly and would reject
 * `session-deletion-kept-worktree`, so they take revision 38 and the window narrows to it.
 */
describe('Local Session kept-worktrees revision (38)', () => {
  beforeEach(() => vi.clearAllMocks())

  it('is supported through the current Host revision, and advertises kept worktrees from 38', () => {
    expect(LOCAL_SESSION_KEPT_WORKTREES_REVISION).toBe(38)
    // Revision 39 added extension installs, 40 Memory providers, and 41 the Pull requests page, the
    // usage-limit resume and the Session Host restart on top.
    expect(LOCAL_SESSION_CURRENT_REVISION).toBe(46)
    expect(LOCAL_SESSION_SUPPORTED_REVISIONS).toEqual([46])
    expect(LOCAL_SESSION_REVISION_37_CAPABILITIES).not.toContain('sessions:kept-worktrees-v1')
    expect(LOCAL_SESSION_REVISION_38_CAPABILITIES).toContain('sessions:kept-worktrees-v1')
  })

  it.each([
    ['sessions:claim-kept-worktree-notices', []],
    ['sessions:acknowledge-kept-worktree-notices', ['claim-1']],
    // The Summary's Usage section joined 38 before it shipped (#511).
    ['providers:get-usage', ['anthropic']],
    // Restart now's stop as the app's update joined 38 before it shipped (#667).
    ['agent:interrupt-runs-for-update', []],
  ] as const)('requires revision 38 for %s', (channel, args) => {
    expect(HOST_UI_REVISION_38_REQUIRED_CHANNELS).toContain(channel)
    const command = hostUi(channel, args)
    expect(requiredHostUiRevision({ channel, args: [] })).toBe(38)
    expect(() => decodeLocalSessionCommandPayloadForRevision(command, 37)).toThrow(/revision 38/)
    expect(decodeLocalSessionCommandPayloadForRevision(command, 38)).toEqual(command)
    expect(supportedRevisionsForCommand(command)).toEqual([46])
  })

  it('leaves Memory on revision 37, where beta.56 shipped it', () => {
    expect(requiredHostUiRevision({ channel: 'memory:list-notes', args: [] })).toBe(37)
  })

  it.each([
    [
      'sessions:claim-kept-worktree-notices',
      'The connected Session Host does not support naming the worktrees a deleted Session kept.',
    ],
    ['providers:get-usage', 'The connected Session Host does not support reading provider usage.'],
    [
      'agent:interrupt-runs-for-update',
      'The connected Session Host does not support stopping Runs for an update.',
    ],
  ] as const)('names what a revision-37 Host lacks before sending %s', async (channel, message) => {
    vi.mocked(openLocalSessionConnection).mockResolvedValue(
      fromPartial({
        socket: { destroy: vi.fn() },
        reader: { next: vi.fn() },
        negotiation: fromAny({
          accepted: true,
          protocol: 'openwaggle-local-session',
          revision: 37,
          hostInstanceId: 'old-host',
          capabilities: LOCAL_SESSION_REVISION_37_CAPABILITIES,
        }),
      }),
    )

    await expect(
      executeLocalSessionCommand({
        paths: resolveLocalSessionHostPaths({ userDataRoot: '/test-profile' }),
        payload: hostUi(channel),
        clientKind: 'gui',
        clientVersion: 'test',
        supportedRevisions: [37],
      }),
    ).rejects.toMatchObject({ message, incompatible: true })
    expect(writeLocalSessionFrame).not.toHaveBeenCalled()
  })

  it('refuses a revision-37 client at the handshake', () => {
    expect(
      negotiateLocalSessionProtocol(
        {
          protocol: 'openwaggle-local-session',
          supportedRevisions: [37],
          clientKind: 'gui',
          clientVersion: '1.0.0-beta.56',
        },
        'host',
      ),
    ).toMatchObject({ accepted: false, code: 'incompatible_protocol', supportedRevisions: [46] })
  })

  it('keeps the kept-worktree event to the desktop app, since it carries an absolute path', () => {
    expect(DESKTOP_ONLY_SESSIONLESS_HOST_EVENT_KINDS).toContain('session-deletion-kept-worktree')
  })

  it('refuses a claim and its acknowledgement while the Host drains', () => {
    // Neither is a read: a claim moves the notices to one window. A draining Host refuses them as
    // it refuses other writes, and the notices it holds end with it (the folders stay on disk).
    expect(isAdmittedWhileDraining(hostUi('sessions:claim-kept-worktree-notices'))).toBe(false)
    expect(
      isAdmittedWhileDraining(hostUi('sessions:acknowledge-kept-worktree-notices', ['claim-1'])),
    ).toBe(false)
  })
})
