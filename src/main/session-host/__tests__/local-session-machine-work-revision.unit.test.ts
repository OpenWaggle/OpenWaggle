import { decodeUnknownOrThrow } from '@shared/schema'
import { localSessionClientFrameSchema } from '@shared/schemas/local-session-protocol'
import {
  HOST_UI_REVISION_34_READ_ONLY_CHANNELS,
  HOST_UI_REVISION_34_REQUIRED_CHANNELS,
  MACHINE_V1_CHANNELS,
  MACHINE_V1_INTERACTIVE_CHANNELS,
  MACHINE_V1_READ_ONLY_CHANNELS,
} from '@shared/types/host-ui-machine-channels/revision-34'
import { HOST_BACKED_GUI_CHANNELS } from '@shared/types/host-ui-protocol'
import {
  LOCAL_SESSION_CAPABILITIES,
  LOCAL_SESSION_CURRENT_REVISION,
  LOCAL_SESSION_MACHINE_WORK_REVISION,
  LOCAL_SESSION_REVISION_33_CAPABILITIES,
  LOCAL_SESSION_REVISION_34_CAPABILITIES,
  LOCAL_SESSION_SUPPORTED_REVISIONS,
} from '@shared/types/local-session-protocol-revisions'
import { describe, expect, it } from 'vitest'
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
  it('supports revision 34 alone, so a Host never meets a window that owns PTYs again', () => {
    expect(LOCAL_SESSION_MACHINE_WORK_REVISION).toBe(34)
    expect(LOCAL_SESSION_CURRENT_REVISION).toBe(34)
    expect(LOCAL_SESSION_SUPPORTED_REVISIONS).toEqual([34])
  })

  it('advertises the machine work capability from revision 34 only', () => {
    expect(LOCAL_SESSION_REVISION_33_CAPABILITIES).not.toContain('host:machine-work-v1')
    expect(LOCAL_SESSION_REVISION_34_CAPABILITIES).toContain('host:machine-work-v1')
    expect(LOCAL_SESSION_CAPABILITIES).toEqual(LOCAL_SESSION_REVISION_34_CAPABILITIES)
  })

  it('refuses a revision-33 client and attaches a revision-34 one', () => {
    expect(negotiateLocalSessionProtocol(hello([33]), 'host')).toEqual({
      accepted: false,
      protocol: 'openwaggle-local-session',
      code: 'incompatible_protocol',
      supportedRevisions: [34],
    })
    expect(negotiateLocalSessionProtocol(hello([34, 33]), 'host')).toMatchObject({
      accepted: true,
      revision: 34,
      capabilities: expect.arrayContaining(['host:machine-work-v1']),
    })
  })

  // Packages add channels to their own area file; these hold whatever they add.
  it('keeps every area channel in the lists the protocol reads', () => {
    const hostBacked = new Set<string>(HOST_BACKED_GUI_CHANNELS)
    const required = new Set<string>(HOST_UI_REVISION_34_REQUIRED_CHANNELS)
    const machine = new Set<string>(MACHINE_V1_CHANNELS)

    expect(HOST_UI_REVISION_34_REQUIRED_CHANNELS.filter((name) => !hostBacked.has(name))).toEqual(
      [],
    )
    expect(HOST_UI_REVISION_34_READ_ONLY_CHANNELS.filter((name) => !required.has(name))).toEqual([])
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
