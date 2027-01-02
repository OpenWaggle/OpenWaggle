import { decodeUnknownOrThrow } from '@shared/schema'
import {
  decodeLocalSessionCommandPayload,
  decodeLocalSessionCommandPayloadForRevision,
  localSessionClientFrameSchema,
} from '@shared/schemas/local-session-protocol'
import {
  HOST_UI_REVISION_35_READ_ONLY_CHANNELS,
  HOST_UI_REVISION_35_REQUIRED_CHANNELS,
  MACHINE_V1_CHANNELS,
  MACHINE_V1_INTERACTIVE_CHANNELS,
  MACHINE_V1_READ_ONLY_CHANNELS,
} from '@shared/types/host-ui-machine-channels/revision-35'
import { HOST_BACKED_GUI_CHANNELS } from '@shared/types/host-ui-protocol'
import {
  LOCAL_SESSION_CAPABILITIES,
  LOCAL_SESSION_CURRENT_REVISION,
  LOCAL_SESSION_MACHINE_WORK_REVISION,
  LOCAL_SESSION_REVISION_33_CAPABILITIES,
  LOCAL_SESSION_REVISION_34_CAPABILITIES,
  LOCAL_SESSION_REVISION_35_CAPABILITIES,
  LOCAL_SESSION_REVISION_36_CAPABILITIES,
  LOCAL_SESSION_REVISION_37_CAPABILITIES,
  LOCAL_SESSION_REVISION_38_CAPABILITIES,
  LOCAL_SESSION_REVISION_39_CAPABILITIES,
  LOCAL_SESSION_REVISION_40_CAPABILITIES,
  LOCAL_SESSION_REVISION_41_CAPABILITIES,
  LOCAL_SESSION_REVISION_42_CAPABILITIES,
  LOCAL_SESSION_REVISION_43_CAPABILITIES,
  LOCAL_SESSION_REVISION_44_CAPABILITIES,
  LOCAL_SESSION_REVISION_45_CAPABILITIES,
  LOCAL_SESSION_REVISION_46_CAPABILITIES,
  LOCAL_SESSION_REVISION_47_CAPABILITIES,
  LOCAL_SESSION_REVISION_48_CAPABILITIES,
  LOCAL_SESSION_RUN_START_MODEL_REVISION,
  LOCAL_SESSION_SUPPORTED_REVISIONS,
} from '@shared/types/local-session-protocol-revisions'
import { describe, expect, it } from 'vitest'
import { supportedRevisionsForCommand } from '../local-session-client'
import { negotiateLocalSessionProtocol } from '../local-session-negotiation'

function hello(supportedRevisions: readonly number[]) {
  return {
    protocol: 'openwaggle-local-session',
    supportedRevisions,
    clientKind: 'gui',
    clientVersion: 'test',
  } as const
}

describe('Local Session machine work revision (ADR 0079)', () => {
  it('supports no revision before 35, so a Host never meets a window that owns PTYs again', () => {
    expect(LOCAL_SESSION_MACHINE_WORK_REVISION).toBe(35)
    // Revision 36 added refusal messages, 37 Memory, 38 kept worktrees, 39 extension installs,
    // report wake and Parallel Waggle, 40 Memory providers, 41 the Pull requests page, the
    // usage-limit resume and the Session Host restart, 42 Issues, 43 repository cloning, 44
    // Favorite projects, 45 background repository cloning, 46 repository publishing, 47 the review
    // diff, and 48 Work on this for an issue; all keep
    // machine work.
    expect(LOCAL_SESSION_CURRENT_REVISION).toBe(48)
    expect(LOCAL_SESSION_SUPPORTED_REVISIONS).toEqual([48])
    // Revision 34 shipped in beta.53 as the run-start model revision and keeps that meaning.
    expect(LOCAL_SESSION_RUN_START_MODEL_REVISION).toBe(34)
  })

  it('advertises the machine work capability from revision 35 only', () => {
    expect(LOCAL_SESSION_REVISION_33_CAPABILITIES).not.toContain('host:machine-work-v1')
    expect(LOCAL_SESSION_REVISION_34_CAPABILITIES).not.toContain('host:machine-work-v1')
    expect(LOCAL_SESSION_REVISION_34_CAPABILITIES).toContain('sessions:run-start-model-v1')
    expect(LOCAL_SESSION_REVISION_35_CAPABILITIES).toContain('host:machine-work-v1')
    expect(LOCAL_SESSION_REVISION_36_CAPABILITIES).toContain('host:machine-work-v1')
    expect(LOCAL_SESSION_REVISION_37_CAPABILITIES).toContain('host:machine-work-v1')
    expect(LOCAL_SESSION_REVISION_38_CAPABILITIES).toContain('host:machine-work-v1')
    expect(LOCAL_SESSION_REVISION_39_CAPABILITIES).toContain('host:machine-work-v1')
    expect(LOCAL_SESSION_REVISION_40_CAPABILITIES).toContain('host:machine-work-v1')
    expect(LOCAL_SESSION_REVISION_41_CAPABILITIES).toContain('host:machine-work-v1')
    expect(LOCAL_SESSION_REVISION_42_CAPABILITIES).toContain('host:machine-work-v1')
    expect(LOCAL_SESSION_REVISION_43_CAPABILITIES).toContain('host:machine-work-v1')
    expect(LOCAL_SESSION_REVISION_44_CAPABILITIES).toContain('host:machine-work-v1')
    expect(LOCAL_SESSION_REVISION_45_CAPABILITIES).toContain('host:machine-work-v1')
    expect(LOCAL_SESSION_REVISION_46_CAPABILITIES).toContain('host:machine-work-v1')
    expect(LOCAL_SESSION_REVISION_47_CAPABILITIES).toContain('host:machine-work-v1')
    expect(LOCAL_SESSION_REVISION_48_CAPABILITIES).toContain('host:machine-work-v1')
    expect(LOCAL_SESSION_CAPABILITIES).toEqual(LOCAL_SESSION_REVISION_48_CAPABILITIES)
  })

  it.each([
    [[33]],
    [[34]],
    [[34, 33]],
    [[35]],
    [[36]],
    [[37]],
    [[38]],
    [[39]],
    [[40]],
    [[41]],
    [[42]],
    [[43]],
    [[44]],
    [[45]],
    [[46]],
    [[47]],
  ])(
    'refuses a client that offers only %j: the beta.52 to beta.61 apps, a build of main before revision 48, and earlier builds',
    (offered) => {
      expect(negotiateLocalSessionProtocol(hello(offered), 'host')).toEqual({
        accepted: false,
        protocol: 'openwaggle-local-session',
        code: 'incompatible_protocol',
        supportedRevisions: [48],
      })
    },
  )

  it('sends a machine work channel only to a Host of revision 35 or later', () => {
    const payload = decodeLocalSessionCommandPayload({
      contract: 'host-ui-v1',
      request: {
        contractVersion: 1,
        requestId: 'git-status',
        channel: 'git:status',
        args: [{ kind: 'value', value: '/project' }],
      },
    })
    expect(supportedRevisionsForCommand(payload)).toEqual([48])
    expect(() => decodeLocalSessionCommandPayloadForRevision(payload, 34)).toThrow(/revision 35/)
    expect(decodeLocalSessionCommandPayloadForRevision(payload, 35)).toEqual(payload)
  })

  it('attaches a current client with machine work', () => {
    expect(negotiateLocalSessionProtocol(hello([48, 43]), 'host')).toMatchObject({
      accepted: true,
      revision: 48,
      capabilities: expect.arrayContaining(['host:machine-work-v1']),
    })
  })

  // Packages add channels to their own area file; these hold whatever they add.
  it('keeps every area channel in the lists the protocol reads', () => {
    const hostBacked = new Set<string>(HOST_BACKED_GUI_CHANNELS)
    const required = new Set<string>(HOST_UI_REVISION_35_REQUIRED_CHANNELS)
    const machine = new Set<string>(MACHINE_V1_CHANNELS)

    expect(HOST_UI_REVISION_35_REQUIRED_CHANNELS.filter((name) => !hostBacked.has(name))).toEqual(
      [],
    )
    expect(HOST_UI_REVISION_35_READ_ONLY_CHANNELS.filter((name) => !required.has(name))).toEqual([])
    expect(
      [...MACHINE_V1_INTERACTIVE_CHANNELS, ...MACHINE_V1_READ_ONLY_CHANNELS].filter(
        (name) => !machine.has(name),
      ),
    ).toEqual([])
    // A channel goes over one transport: a Host UI call or the machine connection.
    expect(MACHINE_V1_CHANNELS.filter((name) => required.has(name))).toEqual([])
  })

  it('reads machine and stream acknowledgement frames from a client', () => {
    const machine = {
      kind: 'machine',
      requestId: 'request-1',
      channel: 'terminal:write',
      laneKey: 'terminal:owner:terminal-1',
      args: [{ kind: 'value', value: 'ls\n' }],
    }
    expect(decodeUnknownOrThrow(localSessionClientFrameSchema, machine)).toEqual(machine)
    const ack = {
      kind: 'stream-ack',
      streamId: 'stream-1',
      ack: { kind: 'received', through: 3 },
    }
    expect(decodeUnknownOrThrow(localSessionClientFrameSchema, ack)).toEqual(ack)
  })

  it('refuses a lane key longer than its bound', () => {
    expect(() =>
      decodeUnknownOrThrow(localSessionClientFrameSchema, {
        kind: 'machine',
        requestId: 'request-1',
        channel: 'terminal:write',
        laneKey: 'x'.repeat(1025),
        args: [],
      }),
    ).toThrow()
  })
})
