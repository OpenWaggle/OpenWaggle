import { fromAny, fromPartial } from '@total-typescript/shoehorn'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { requiredHostUiRevision } from '../../../shared/schemas/local-session-command-revision'
import {
  decodeLocalSessionCommandPayload,
  decodeLocalSessionCommandPayloadForRevision,
} from '../../../shared/schemas/local-session-protocol'
import { HOST_BACKED_GUI_CHANNELS } from '../../../shared/types/host-ui-protocol'
import {
  HOST_UI_REVISION_39_PARALLEL_WAGGLE_CHANNELS,
  HOST_UI_REVISION_39_READ_ONLY_CHANNELS,
  HOST_UI_REVISION_39_SETTLING_CHANNELS,
} from '../../../shared/types/host-ui-revision-39'
import {
  LOCAL_SESSION_CURRENT_REVISION,
  LOCAL_SESSION_PARALLEL_WAGGLE_REVISION,
  LOCAL_SESSION_REVISION_38_CAPABILITIES,
  LOCAL_SESSION_REVISION_39_CAPABILITIES,
  LOCAL_SESSION_SUPPORTED_REVISIONS,
} from '../../../shared/types/local-session-protocol-revisions'
import {
  DESKTOP_ONLY_SESSIONLESS_HOST_EVENT_KINDS,
  isSessionlessHostEvent,
} from '../../../shared/types/session-host-event'
import { requiredCapabilityForSessionEvent } from '../../domain/session-control/session-event-capability'
import { executeLocalSessionCommand, supportedRevisionsForCommand } from '../local-session-client'
import {
  openLocalSessionConnection,
  writeLocalSessionFrame,
} from '../local-session-client-connection'
import { isAdmittedWhileDraining } from '../local-session-drain-admission'
import { decideSessionHostEvent } from '../local-session-event-validation'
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

const GROUP = {
  id: 'group-1',
  title: 'Add the thing',
  promptExcerpt: 'Add the thing.',
  projectPath: '/work/project',
  baseRef: 'main',
  baseCommit: 'abc123',
  workspace: 'separate-worktrees',
  autoFuse: false,
  fusionModel: null,
  fusionThinkingLevel: 'medium',
  status: 'running',
  createdAt: 1,
  updatedAt: 2,
  members: [],
}

function envelope(payload: object) {
  return { cursor: { hostInstanceId: 'host-1', sequence: 3 }, timestamp: 10, payload }
}

/*
 * Revision 38 shipped in beta.57 without Parallel Waggle (ADR 0100). A revision-38 Host does not
 * know its channels, and a revision-38 desktop app skips the group event as one it cannot decode,
 * so they take revision 39 (Memory providers took 40 after it), and the window narrows to the current one.
 */
describe('Local Session Parallel Waggle revision (39)', () => {
  beforeEach(() => vi.clearAllMocks())

  it('is supported through the current Host revision, and advertises Parallel Waggle from 39', () => {
    expect(LOCAL_SESSION_PARALLEL_WAGGLE_REVISION).toBe(39)
    expect(LOCAL_SESSION_CURRENT_REVISION).toBeGreaterThanOrEqual(39)
    expect(LOCAL_SESSION_SUPPORTED_REVISIONS).toEqual([LOCAL_SESSION_CURRENT_REVISION])
    expect(LOCAL_SESSION_REVISION_38_CAPABILITIES).not.toContain('host-ui:parallel-waggle-v1')
    expect(LOCAL_SESSION_REVISION_39_CAPABILITIES).toContain('host-ui:parallel-waggle-v1')
  })

  it('declares fifteen channels, each Host-backed and each needing revision 39', () => {
    expect(HOST_UI_REVISION_39_PARALLEL_WAGGLE_CHANNELS).toHaveLength(15)
    for (const channel of HOST_UI_REVISION_39_PARALLEL_WAGGLE_CHANNELS) {
      expect(HOST_BACKED_GUI_CHANNELS).toContain(channel)
      expect(requiredHostUiRevision({ channel, args: [] })).toBe(39)
    }
  })

  it.each(HOST_UI_REVISION_39_PARALLEL_WAGGLE_CHANNELS)(
    'sends %s only to a revision-39 Host',
    (channel) => {
      const command = hostUi(channel)
      expect(supportedRevisionsForCommand(command)).toEqual([LOCAL_SESSION_CURRENT_REVISION])
      expect(() => decodeLocalSessionCommandPayloadForRevision(command, 38)).toThrow(/revision 39/)
      expect(decodeLocalSessionCommandPayloadForRevision(command, 39)).toEqual(command)
    },
  )

  it('leaves kept worktrees on revision 38 and Memory on 37', () => {
    expect(
      requiredHostUiRevision({ channel: 'sessions:claim-kept-worktree-notices', args: [] }),
    ).toBe(38)
    expect(requiredHostUiRevision({ channel: 'memory:list-notes', args: [] })).toBe(37)
  })

  it('names what a revision-38 Host lacks before sending a channel', async () => {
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
        payload: hostUi('parallel-waggle:list-groups'),
        clientKind: 'gui',
        clientVersion: 'test',
        supportedRevisions: [38],
      }),
    ).rejects.toThrow('The connected Session Host does not support Parallel Waggle.')
    expect(writeLocalSessionFrame).not.toHaveBeenCalled()
  })

  it('refuses a revision-38 client at the handshake', () => {
    expect(
      negotiateLocalSessionProtocol(
        {
          protocol: 'openwaggle-local-session',
          supportedRevisions: [38],
          clientKind: 'gui',
          clientVersion: '1.0.0-beta.57',
        },
        'host',
      ),
    ).toMatchObject({
      accepted: false,
      code: 'incompatible_protocol',
      supportedRevisions: [LOCAL_SESSION_CURRENT_REVISION],
    })
  })

  describe('while the Host drains', () => {
    it.each(HOST_UI_REVISION_39_READ_ONLY_CHANNELS)('answers the read %s', (channel) => {
      expect(isAdmittedWhileDraining(hostUi(channel))).toBe(true)
    })

    it.each(HOST_UI_REVISION_39_SETTLING_CHANNELS)(
      'answers %s, one short file write',
      (channel) => {
        expect(isAdmittedWhileDraining(hostUi(channel))).toBe(true)
      },
    )

    it('refuses the group commands, which start or move Sessions and worktrees', () => {
      const answered = new Set<string>([
        ...HOST_UI_REVISION_39_READ_ONLY_CHANNELS,
        ...HOST_UI_REVISION_39_SETTLING_CHANNELS,
      ])
      const commands = HOST_UI_REVISION_39_PARALLEL_WAGGLE_CHANNELS.filter(
        (channel) => !answered.has(channel),
      )
      expect(commands.toSorted()).toEqual([
        'parallel-waggle:add-attempt',
        'parallel-waggle:archive-group',
        'parallel-waggle:create-group',
        'parallel-waggle:detach-member',
        'parallel-waggle:keep',
        'parallel-waggle:retry-attempt',
        'parallel-waggle:start-fusion',
      ])
      for (const channel of commands) {
        expect([channel, isAdmittedWhileDraining(hostUi(channel))]).toEqual([channel, false])
      }
    })
  })

  describe('the group event', () => {
    const upserted = {
      kind: 'parallel-waggle-group-changed',
      event: { type: 'upserted', group: GROUP },
    }
    const removed = {
      kind: 'parallel-waggle-group-changed',
      event: { type: 'removed', groupId: 'group-1', reason: 'dissolved' },
    }

    it.each([
      ['a group summary', upserted],
      ['a removal', removed],
    ])('relays %s unchanged', (_label, payload) => {
      const value = envelope(payload)
      expect(decideSessionHostEvent(value)).toEqual({
        action: 'relay',
        envelope: value,
        droppedUserMessage: false,
      })
    })

    it.each([
      [
        'a summary with an unknown status',
        { ...upserted, event: { type: 'upserted', group: { ...GROUP, status: 'paused' } } },
      ],
      ['a removal with no reason', { ...removed, event: { type: 'removed', groupId: 'group-1' } }],
      ['an unknown change', { ...removed, event: { type: 'renamed', groupId: 'group-1' } }],
    ])('skips %s past its cursor', (_label, payload) => {
      const value = envelope(payload)
      expect(decideSessionHostEvent(value)).toEqual({ action: 'skip', cursor: value.cursor })
    })

    it('is a sessionless event for the desktop app alone, as it names a project folder', () => {
      expect(isSessionlessHostEvent(fromAny(upserted))).toBe(true)
      expect(DESKTOP_ONLY_SESSIONLESS_HOST_EVENT_KINDS).toContain('parallel-waggle-group-changed')
    })

    it('needs the capability to read Sessions, since it quotes replies', () => {
      expect(requiredCapabilityForSessionEvent(fromAny(upserted))).toBe('sessions:read')
    })
  })
})
