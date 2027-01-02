import { describe, expect, it } from 'vitest'
import {
  requiredHostUiRevision,
  requiredLocalSessionCommandRevision,
} from '../../../shared/schemas/local-session-command-revision'
import { negotiateLocalSessionProtocol } from '../local-session-negotiation'
import {
  decodeLocalSessionCommandPayload,
  decodeLocalSessionCommandPayloadForRevision,
} from '../../../shared/schemas/local-session-protocol'
import { HOST_BACKED_GUI_CHANNELS } from '../../../shared/types/host-ui-protocol'
import { HOST_UI_REVISION_40_REQUIRED_CHANNELS } from '../../../shared/types/host-ui-revision-40'
import {
  HOST_UI_REVISION_41_READ_ONLY_CHANNELS,
  HOST_UI_REVISION_41_REQUIRED_CHANNELS,
} from '../../../shared/types/host-ui-revision-41'
import {
  LOCAL_SESSION_CURRENT_REVISION,
  LOCAL_SESSION_PULL_REQUESTS_PAGE_REVISION,
  LOCAL_SESSION_REVISION_40_CAPABILITIES,
  LOCAL_SESSION_REVISION_41_CAPABILITIES,
  LOCAL_SESSION_SUPPORTED_REVISIONS,
} from '../../../shared/types/local-session-protocol'
import { isReadOnlyHostUiInvocation } from '../../application/host-ui-read-only-invocation'
import { supportedRevisionsForCommand } from '../local-session-client'

const TARGET = { url: 'https://github.com/acme/widgets/pull/7' }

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
 * Revision 41 is the Pull requests page (issue #702, ADR 0108). Revision 40 shipped in beta.58
 * without it, so a beta.58 Host knows none of the page's channels, decodes `change-request:read`
 * with two arguments and two section names only, and a beta.58 window would reject the
 * `change-requests-changed` event. The window therefore narrows to 41.
 */
describe('Local Session Pull requests page revision (41)', () => {
  it('is supported through the current revision and advertises its capability from 41', () => {
    expect(LOCAL_SESSION_PULL_REQUESTS_PAGE_REVISION).toBe(41)
    expect(LOCAL_SESSION_CURRENT_REVISION).toBe(48)
    expect(LOCAL_SESSION_SUPPORTED_REVISIONS).toEqual([48])
    expect(LOCAL_SESSION_REVISION_40_CAPABILITIES).not.toContain('host-ui:pull-requests-page-v1')
    expect(LOCAL_SESSION_REVISION_41_CAPABILITIES).toContain('host-ui:pull-requests-page-v1')
  })

  it('keeps what beta.58 shipped as revision 40 apart from what came after it', () => {
    expect(HOST_UI_REVISION_41_REQUIRED_CHANNELS).toEqual([
      'change-requests:list',
      'change-requests:figure',
      'change-requests:write-candidate',
      'change-requests:write-confirmed',
      'change-requests:review-draft',
      'change-requests:work-on',
      'change-requests:linked-sessions',
    ])
    for (const channel of HOST_UI_REVISION_41_REQUIRED_CHANNELS) {
      expect(HOST_UI_REVISION_40_REQUIRED_CHANNELS).not.toContain(channel)
      expect(HOST_BACKED_GUI_CHANNELS).toContain(channel)
    }
    expect(HOST_UI_REVISION_40_REQUIRED_CHANNELS).toContain('change-request:read')
  })

  it('leaves revision 40 as 1.0.0-beta.58 shipped it', () => {
    // A released revision is frozen. A branch that joined 40 before the release and merges after
    // it must move its channels and capabilities to the current revision, not add them here.
    expect(HOST_UI_REVISION_40_REQUIRED_CHANNELS).toEqual([
      'memory:list-providers',
      'memory:update-providers',
      'memory:provider-notes-count',
      'memory:copy-notes',
      'memory:import-sources',
      'memory:import-preview',
      'memory:import-notes',
      'memory:resolve-note-link',
      'memory:revoke-note-link-scheme',
      'usage-cost:get-layout',
      'source-control:save-host-token',
      'source-control:remove-host-token',
      'linked-change-requests:list',
      'linked-change-requests:summaries',
      'linked-change-requests:link',
      'linked-change-requests:unlink',
      'change-request-watch:start',
      'change-request-watch:stop',
      'parallel-waggle:ask-other-models',
      'parallel-waggle:get-default-lineups',
      'parallel-waggle:set-default-lineup',
      'parallel-waggle:list-held-sessions',
      'change-request:read',
    ])
    expect(LOCAL_SESSION_REVISION_40_CAPABILITIES).toHaveLength(52)
    expect(LOCAL_SESSION_REVISION_40_CAPABILITIES.slice(-2)).toEqual([
      'memory:providers-v1',
      'sessions:parallel-waggle-v1',
    ])
  })

  it.each(HOST_UI_REVISION_41_REQUIRED_CHANNELS)(
    'sends %s only to a revision-41 Host',
    (channel) => {
      const command = hostUi(channel)

      expect(requiredHostUiRevision({ channel, args: [] })).toBe(41)
      expect(supportedRevisionsForCommand(command)).toEqual([48])
      expect(() => decodeLocalSessionCommandPayloadForRevision(command, 40)).toThrow(/revision 41/)
      expect(decodeLocalSessionCommandPayloadForRevision(command, 41)).toEqual(command)
    },
  )

  it.each([
    ['checks', [TARGET, 'checks'], 40],
    ['conversation', [TARGET, 'conversation'], 40],
    ['a page section by name', [TARGET, 'detail'], 41],
    ['a page section with its parameter', [TARGET, { section: 'commits', cursor: null }], 41],
    ['a third argument', [TARGET, 'checks', { fresh: true }], 41],
  ] as const)('reads %s of a request at the revision that carries it', (_what, args, revision) => {
    const command = hostUi('change-request:read', args)

    expect(requiredLocalSessionCommandRevision(command)).toBe(revision)
    if (revision === 41) {
      expect(() => decodeLocalSessionCommandPayloadForRevision(command, 40)).toThrow(/revision 41/)
    } else {
      expect(decodeLocalSessionCommandPayloadForRevision(command, 40)).toEqual(command)
    }
  })

  it.each([
    ['names no section', [{ kind: 'value', value: TARGET }], 40],
    ['leaves the section undefined', [{ kind: 'value', value: TARGET }, { kind: 'undefined' }], 40],
    [
      'names a section no Host knows',
      [
        { kind: 'value', value: TARGET },
        { kind: 'value', value: 'bogus' },
      ],
      41,
    ],
    [
      'sends null for the section',
      [
        { kind: 'value', value: TARGET },
        { kind: 'value', value: null },
      ],
      41,
    ],
    [
      'passes the third argument as undefined',
      [{ kind: 'value', value: TARGET }, { kind: 'value', value: 'checks' }, { kind: 'undefined' }],
      41,
    ],
  ] as const)(
    'needs the revision its arguments decide for a read that %s',
    (_what, args, revision) => {
      // Either Host refuses the first four. What matters is that none reaches a revision-40 Host
      // in a form it would decode as something else.
      expect(requiredHostUiRevision({ channel: 'change-request:read', args })).toBe(revision)
    },
  )

  it('answers the page’s two reads while the Host drains', () => {
    for (const channel of HOST_UI_REVISION_41_READ_ONLY_CHANNELS) {
      expect(isReadOnlyHostUiInvocation(channel, [])).toBe(true)
    }
  })

  it('refuses a beta.58 client, which offers revision 40, at the handshake', () => {
    expect(
      negotiateLocalSessionProtocol(
        {
          protocol: 'openwaggle-local-session',
          supportedRevisions: [40],
          clientKind: 'gui',
          clientVersion: '1.0.0-beta.58',
        },
        'host',
      ),
    ).toMatchObject({ accepted: false, code: 'incompatible_protocol', supportedRevisions: [48] })
  })
})
