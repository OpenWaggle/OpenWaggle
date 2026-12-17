import { fromAny, fromPartial } from '@total-typescript/shoehorn'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { decodeUnknownExactOrThrow } from '../../../shared/schema'
import { agentLoopInteractionSchema } from '../../../shared/schemas/agent-loop-interaction-request'
import {
  decodeLocalSessionCommandPayload,
  decodeLocalSessionCommandPayloadForRevision,
} from '../../../shared/schemas/local-session-protocol'
import { HOST_UI_REVISION_37_REQUIRED_CHANNELS } from '../../../shared/types/host-ui-protocol'
import {
  LOCAL_SESSION_MEMORY_REVISION,
  LOCAL_SESSION_REVISION_36_CAPABILITIES,
  LOCAL_SESSION_REVISION_37_CAPABILITIES,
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
      args: args.map((value) =>
        value === undefined ? { kind: 'undefined' } : { kind: 'value', value },
      ),
    },
  })
}

function search(chats?: true) {
  return decodeLocalSessionCommandPayload({
    contract: 'session-query-v2',
    request: {
      contractVersion: 2,
      requestId: 'request-search',
      query: { operation: 'search', query: 'notes', limit: 5, ...(chats ? { chats } : {}) },
    },
  })
}

/*
 * Memory (#622) added channels, arguments, a query field and interaction fields after revision 36
 * shipped in beta.55. A revision-36 Host decodes them exactly and would reject them, so they take
 * revision 37 and a client never sends them to an older Host.
 */
describe('Local Session Memory revision (37)', () => {
  beforeEach(() => vi.clearAllMocks())

  it('advertises Memory from revision 37', () => {
    expect(LOCAL_SESSION_MEMORY_REVISION).toBe(37)
    expect(LOCAL_SESSION_REVISION_36_CAPABILITIES).not.toContain('sessions:memory-v1')
    expect(LOCAL_SESSION_REVISION_37_CAPABILITIES).toContain('sessions:memory-v1')
  })

  it.each([...HOST_UI_REVISION_37_REQUIRED_CHANNELS])(
    'sends %s only to a revision-37 Host',
    (channel) => {
      const command = hostUi(channel)
      expect(supportedRevisionsForCommand(command)).toEqual([37])
      expect(() => decodeLocalSessionCommandPayloadForRevision(command, 36)).toThrow(/revision 37/)
      expect(decodeLocalSessionCommandPayloadForRevision(command, 37)).toEqual(command)
    },
  )

  it("sends sessions:delete's deleteSavedNotes only to a revision-37 Host", () => {
    const withNotes = hostUi('sessions:delete', ['session-1', { deleteSavedNotes: false }])
    expect(supportedRevisionsForCommand(withNotes)).toEqual([37])
    expect(() => decodeLocalSessionCommandPayloadForRevision(withNotes, 36)).toThrow(/revision 37/)
    // The options argument itself is older: removing a project still needs revision 24 alone.
    const removing = hostUi('sessions:delete', ['session-1', { removingProject: true }])
    expect(decodeLocalSessionCommandPayloadForRevision(removing, 24)).toEqual(removing)
    const plain = hostUi('sessions:delete', ['session-1'])
    expect(decodeLocalSessionCommandPayloadForRevision(plain, 23)).toEqual(plain)
  })

  it("sends sessions:delete-archived-sessions' options only to a revision-37 Host", () => {
    const withOptions = hostUi('sessions:delete-archived-sessions', [
      ['session-1'],
      { deleteSavedNotes: true },
    ])
    expect(() => decodeLocalSessionCommandPayloadForRevision(withOptions, 36)).toThrow(
      /revision 37/,
    )
    expect(decodeLocalSessionCommandPayloadForRevision(withOptions, 37)).toEqual(withOptions)
    const plain = hostUi('sessions:delete-archived-sessions', [['session-1']])
    expect(decodeLocalSessionCommandPayloadForRevision(plain, 25)).toEqual(plain)
  })

  it('sends a search for Chats alone only to a revision-37 Host', () => {
    expect(supportedRevisionsForCommand(search(true))).toEqual([37])
    expect(() => decodeLocalSessionCommandPayloadForRevision(search(true), 36)).toThrow(
      /revision 37/,
    )
    expect(supportedRevisionsForCommand(search())).toBeUndefined()
    expect(decodeLocalSessionCommandPayloadForRevision(search(), 36)).toEqual(search())
  })

  it('never sends a search for Chats alone to a Host that negotiated revision 36', async () => {
    const destroy = vi.fn()
    vi.mocked(openLocalSessionConnection).mockResolvedValue(
      fromPartial({
        socket: { destroy },
        reader: { next: vi.fn() },
        negotiation: fromAny({
          accepted: true,
          protocol: 'openwaggle-local-session',
          revision: 36,
          hostInstanceId: 'old-host',
          capabilities: LOCAL_SESSION_REVISION_36_CAPABILITIES,
        }),
      }),
    )

    await expect(
      executeLocalSessionCommand({
        paths: resolveLocalSessionHostPaths({ userDataRoot: '/test-profile' }),
        payload: search(true),
        clientKind: 'cli',
        clientVersion: 'test',
        supportedRevisions: [36],
      }),
    ).rejects.toThrow('The connected Session Host does not support searching Chats alone.')
    expect(writeLocalSessionFrame).not.toHaveBeenCalled()
    expect(destroy).toHaveBeenCalledOnce()
  })

  it.each([
    ['memory:list-notes', 'The connected Session Host does not support Memory.'],
    [
      'first-run:detect-ollama',
      "The connected Session Host does not support the welcome dialog's requests.",
    ],
    [
      'agent-definitions:discover-imports',
      "The connected Session Host does not support the welcome dialog's requests.",
    ],
  ])('names what a revision-36 Host lacks for %s', async (channel, message) => {
    vi.mocked(openLocalSessionConnection).mockResolvedValue(
      fromPartial({
        socket: { destroy: vi.fn() },
        reader: { next: vi.fn() },
        negotiation: fromAny({
          accepted: true,
          protocol: 'openwaggle-local-session',
          revision: 36,
          hostInstanceId: 'old-host',
          capabilities: LOCAL_SESSION_REVISION_36_CAPABILITIES,
        }),
      }),
    )

    await expect(
      executeLocalSessionCommand({
        paths: resolveLocalSessionHostPaths({ userDataRoot: '/test-profile' }),
        payload: hostUi(channel),
        clientKind: 'cli',
        clientVersion: 'test',
        supportedRevisions: [36],
      }),
    ).rejects.toThrow(message)
    expect(writeLocalSessionFrame).not.toHaveBeenCalled()
  })

  it('decodes an interaction that names its respondents and carries a note approval', () => {
    const interaction = {
      interactionId: 'interaction-1',
      sessionId: 'session-1',
      runId: 'run-1',
      source: 'pi-ui',
      createdAt: 1,
      respondents: 'person',
      kind: 'confirm',
      title: 'Save this note?',
      message: 'Save this note?',
      purpose: 'user-input',
      note: { change: 'save', text: 'Use bun.', reason: 'The Run read a web page.' },
    }
    expect(decodeUnknownExactOrThrow(agentLoopInteractionSchema, interaction)).toEqual(interaction)
  })

  it('refuses a revision-36 client at the handshake', () => {
    expect(
      negotiateLocalSessionProtocol(
        {
          protocol: 'openwaggle-local-session',
          supportedRevisions: [36],
          clientKind: 'cli',
          clientVersion: '1.0.0-beta.55',
        },
        'host',
      ),
    ).toMatchObject({ accepted: false, code: 'incompatible_protocol', supportedRevisions: [37] })
  })
})
