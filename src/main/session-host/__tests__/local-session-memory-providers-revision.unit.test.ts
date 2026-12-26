import { fromAny, fromPartial } from '@total-typescript/shoehorn'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { requiredHostUiRevision } from '../../../shared/schemas/local-session-command-revision'
import {
  decodeLocalSessionCommandPayload,
  decodeLocalSessionCommandPayloadForRevision,
} from '../../../shared/schemas/local-session-protocol'
import { HOST_UI_REVISION_40_REQUIRED_CHANNELS } from '../../../shared/types/host-ui-protocol'
import {
  LOCAL_SESSION_CURRENT_REVISION,
  LOCAL_SESSION_MEMORY_PROVIDERS_REVISION,
  LOCAL_SESSION_REVISION_39_CAPABILITIES,
  LOCAL_SESSION_REVISION_40_CAPABILITIES,
  LOCAL_SESSION_SUPPORTED_REVISIONS,
} from '../../../shared/types/local-session-protocol-revisions'
import { isReadOnlyHostUiInvocation } from '../../application/host-ui-read-only-invocation'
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

const COPY = { from: 'comb', to: 'ext:obsidian/vault' }
const REQUEST = { url: 'https://github.com/acme/widgets/pull/7' }

/*
 * Revision 40 runs Memory providers together (ADR 0097). A revision-39 Host does not know the
 * channels that list the providers, change them, copy notes between them or import notes, so they
 * take revision 40 and the window narrows to it.
 */
describe('Local Session Memory providers revision (40)', () => {
  beforeEach(() => vi.clearAllMocks())

  it('advertises Memory providers from revision 40, one behind the current one', () => {
    expect(LOCAL_SESSION_MEMORY_PROVIDERS_REVISION).toBe(40)
    expect(LOCAL_SESSION_CURRENT_REVISION).toBe(41)
    expect(LOCAL_SESSION_SUPPORTED_REVISIONS).toEqual([41])
    expect(LOCAL_SESSION_REVISION_39_CAPABILITIES).not.toContain('memory:providers-v1')
    expect(LOCAL_SESSION_REVISION_40_CAPABILITIES).toContain('memory:providers-v1')
  })

  it.each([
    ['memory:list-providers', []],
    ['memory:update-providers', [{ operation: 'set-destination', providerKey: 'comb' }]],
    ['memory:provider-notes-count', ['comb']],
    ['memory:copy-notes', [COPY]],
    ['memory:import-sources', []],
    ['memory:import-preview', [{ kind: 'chosen', name: 'notes.md', text: '- a' }]],
    ['memory:import-notes', [{ origin: 'notes.md', notes: [{ text: 'a' }] }]],
    // Note links (Q53) were added to revision 40 before it shipped.
    ['memory:resolve-note-link', [{ scope: { kind: 'personal' }, noteId: 'n_1' }]],
    ['memory:revoke-note-link-scheme', [{ extensionId: 'notebook', scheme: 'obsidian' }]],
    // Source control host tokens (ADR 0098) were added to revision 40 before it shipped.
    ['source-control:save-host-token', [{ provider: 'github', host: 'github.com', token: 't' }]],
    ['source-control:remove-host-token', [{ provider: 'github', host: 'github.com' }]],
  ] as const)('sends %s only to a revision-40 Host', (channel, args) => {
    expect(HOST_UI_REVISION_40_REQUIRED_CHANNELS).toContain(channel)
    const command = hostUi(channel, args)
    expect(supportedRevisionsForCommand(command)).toEqual([41])
    expect(() => decodeLocalSessionCommandPayloadForRevision(command, 39)).toThrow(/revision 40/)
    expect(decodeLocalSessionCommandPayloadForRevision(command, 40)).toEqual(command)
  })

  it('leaves the notes page on revision 37, where beta.56 shipped it', () => {
    expect(requiredHostUiRevision({ channel: 'memory:list-notes', args: [] })).toBe(37)
    expect(requiredHostUiRevision({ channel: 'memory:manage-notes', args: [] })).toBe(37)
  })

  it('lets a read-only caller list providers and preview an import, but not change anything', () => {
    expect(isReadOnlyHostUiInvocation('memory:list-providers', [])).toBe(true)
    expect(isReadOnlyHostUiInvocation('memory:provider-notes-count', ['comb'])).toBe(true)
    expect(isReadOnlyHostUiInvocation('memory:import-sources', [])).toBe(true)
    expect(isReadOnlyHostUiInvocation('memory:update-providers', [])).toBe(false)
    expect(isReadOnlyHostUiInvocation('memory:copy-notes', [COPY])).toBe(false)
    expect(isReadOnlyHostUiInvocation('memory:import-notes', [])).toBe(false)
    // It may save the person's Allow of a link scheme.
    expect(isReadOnlyHostUiInvocation('memory:resolve-note-link', [])).toBe(false)
    expect(isReadOnlyHostUiInvocation('memory:revoke-note-link-scheme', [])).toBe(false)
  })

  it.each([
    ['memory:list-providers', 'several Memory providers'],
    ['linked-change-requests:list', 'linked change requests'],
    ['change-request-watch:start', 'watching change requests'],
    ['change-request-watch:stop', 'watching change requests'],
    ['change-request:read', "reading a change request's checks and conversation"],
    ['change-request:read', 'the Pull requests page', [REQUEST, 'detail']],
    ['change-request:read', 'the Pull requests page', [REQUEST, 'checks', { fresh: true }]],
    ['change-requests:list', 'the Pull requests page'],
    ['source-control:save-host-token', 'saving source control tokens'],
    ['source-control:remove-host-token', 'saving source control tokens'],
  ] as const)('names what a revision-39 Host lacks before sending %s (%s)', async (...row) => {
    const [channel, lacks, args] = row
    vi.mocked(openLocalSessionConnection).mockResolvedValue(
      fromPartial({
        socket: { destroy: vi.fn() },
        reader: { next: vi.fn() },
        negotiation: fromAny({
          accepted: true,
          protocol: 'openwaggle-local-session',
          revision: 39,
          hostInstanceId: 'old-host',
          capabilities: LOCAL_SESSION_REVISION_39_CAPABILITIES,
        }),
      }),
    )

    await expect(
      executeLocalSessionCommand({
        paths: resolveLocalSessionHostPaths({ userDataRoot: '/test-profile' }),
        payload: hostUi(channel, args),
        clientKind: 'gui',
        clientVersion: 'test',
        supportedRevisions: [39],
      }),
    ).rejects.toThrow(`The connected Session Host does not support ${lacks}.`)
    expect(writeLocalSessionFrame).not.toHaveBeenCalled()
  })

  it('takes revision 40 for Usage layouts and names them to a revision-39 Host', async () => {
    expect(requiredHostUiRevision({ channel: 'usage-cost:get-layout', args: [] })).toBe(40)
    expect(requiredHostUiRevision({ channel: 'usage-cost:get-view', args: [] })).toBeLessThan(40)
    vi.mocked(openLocalSessionConnection).mockResolvedValue(
      fromPartial({
        socket: { destroy: vi.fn() },
        reader: { next: vi.fn() },
        negotiation: fromAny({
          accepted: true,
          protocol: 'openwaggle-local-session',
          revision: 39,
          hostInstanceId: 'old-host',
          capabilities: LOCAL_SESSION_REVISION_39_CAPABILITIES,
        }),
      }),
    )

    await expect(
      executeLocalSessionCommand({
        paths: resolveLocalSessionHostPaths({ userDataRoot: '/test-profile' }),
        payload: hostUi('usage-cost:get-layout', [
          { preset: '7d', origin: 'all', layout: 'projects' },
        ]),
        clientKind: 'gui',
        clientVersion: 'test',
        supportedRevisions: [39],
      }),
    ).rejects.toThrow('The connected Session Host does not support Usage layouts.')
    expect(writeLocalSessionFrame).not.toHaveBeenCalled()
  })

  it('refuses a revision-39 client at the handshake', () => {
    expect(
      negotiateLocalSessionProtocol(
        {
          protocol: 'openwaggle-local-session',
          supportedRevisions: [39],
          clientKind: 'gui',
          clientVersion: '1.0.0-beta.57',
        },
        'host',
      ),
    ).toMatchObject({ accepted: false, code: 'incompatible_protocol', supportedRevisions: [41] })
  })
})
