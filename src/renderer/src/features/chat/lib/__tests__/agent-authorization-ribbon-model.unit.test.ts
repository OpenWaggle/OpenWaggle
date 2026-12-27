import type { AgentAuthorizationScopeKey } from '@shared/types/agent-authorization-grants'
import type { AgentLoopInteraction } from '@shared/types/agent-loop-interaction'
import { SessionId } from '@shared/types/brand'
import { pullRequestScopeKey } from '@shared/types/pull-request-authorization'
import { fromPartial } from '@total-typescript/shoehorn'
import { describe, expect, it } from 'vitest'
import {
  allowScopeChoices,
  isAuthorizationRequest,
  isPromptInteraction,
  queuedRequestCount,
  ribbonTargetLine,
} from '../agent-authorization-ribbon-model'

const SESSION_ID = SessionId('session-1')

const toolCallKey: AgentAuthorizationScopeKey = {
  capability: 'mcp.tool-call',
  requester: 'github-issues',
  requesterId: 'github-issues-id',
  resource: 'list_issues',
}

const samplingKey: AgentAuthorizationScopeKey = {
  capability: 'mcp.sampling',
  requester: 'github-issues',
  requesterId: 'github-issues-id',
}

/**
 * `fromPartial` rather than a cast: these cases deliberately vary `kind` and `purpose`, which selects
 * a different member of the interaction union, and the repository forbids type assertions.
 */
function unscopedInteraction(overrides: Partial<AgentLoopInteraction> = {}) {
  const interaction: AgentLoopInteraction = fromPartial({
    createdAt: 1,
    interactionId: 'i-1',
    kind: 'confirm',
    purpose: 'authorization',
    runId: 'run-1',
    sessionId: SESSION_ID,
    source: 'pi-ui',
    title: 'Allow?',
    ...overrides,
  })
  return interaction
}

function interaction(overrides: Partial<AgentLoopInteraction> = {}) {
  return unscopedInteraction({ scopeKey: toolCallKey, ...overrides })
}

describe('isAuthorizationRequest', () => {
  it('accepts a confirm that declares the authorization purpose and carries a key', () => {
    expect(isAuthorizationRequest(interaction())).toBe(true)
  })

  it.each(['user-input', 'disclosure', 'external-navigation'] as const)(
    'rejects the %s purpose even when a key is present',
    (purpose) => {
      expect(isAuthorizationRequest(interaction({ purpose }))).toBe(false)
    },
  )

  it('rejects an authorization purpose with no key, since there is nothing to scope a grant to', () => {
    expect(isAuthorizationRequest(unscopedInteraction())).toBe(false)
  })
})

describe('ribbonTargetLine', () => {
  it('names the resource when the key has one', () => {
    expect(ribbonTargetLine(toolCallKey)).toBe('list_issues · Run a tool')
  })

  it('falls back to the requester when the capability has no resource', () => {
    expect(ribbonTargetLine(samplingKey)).toBe('github-issues · Use your model')
  })
})

describe('allowScopeChoices', () => {
  it('offers session before project, narrowest first', () => {
    expect(allowScopeChoices(toolCallKey, 'myproject').map((choice) => choice.scope)).toEqual([
      'session',
      'project',
    ])
  })

  it('names the resource, the requester and the project in the standing choice', () => {
    const [, project] = allowScopeChoices(toolCallKey, 'myproject')

    expect(project?.label).toBe('Always allow list_issues for github-issues in myproject')
  })

  // The Host keeps a project approval for the Session when it has no project, so a Chat (ADR 0076)
  // is not offered one it would not get.
  it('offers a Session with no project, as a Chat, only the session choice', () => {
    expect(allowScopeChoices(toolCallKey, null)).toEqual([
      { scope: 'session', label: 'Allow for this session' },
    ])
  })

  it('uses the requester as the target when there is no resource', () => {
    const [, project] = allowScopeChoices(samplingKey, 'myproject')

    expect(project?.label).toBe('Always allow github-issues for github-issues in myproject')
  })
})

const REPOSITORY = 'github.com/OpenWaggle/OpenWaggle'
const HEAD = 'c'.repeat(40)

function choicesFor(...args: Parameters<typeof pullRequestScopeKey>) {
  // The project name never changes what a pull request write offers.
  return allowScopeChoices(pullRequestScopeKey(...args), 'jotter').map((choice) => choice.label)
}

describe('allowScopeChoices for the pull request tools', () => {
  it.each([
    ['comment', 'Always allow comments on pull requests in OpenWaggle/OpenWaggle on this machine'],
    ['edit', 'Always allow pull request edits in OpenWaggle/OpenWaggle on this machine'],
    [
      'close',
      'Always allow closing and reopening pull requests in OpenWaggle/OpenWaggle on this machine',
    ],
    [
      'reopen',
      'Always allow closing and reopening pull requests in OpenWaggle/OpenWaggle on this machine',
    ],
    ['rerun-checks', 'Always allow re-running checks in OpenWaggle/OpenWaggle on this machine'],
  ] as const)('offers %s for the session and always, in the repository', (write, always) => {
    expect(choicesFor(write, `${REPOSITORY}#12`, 'github')).toEqual([
      'Allow for this session',
      always,
    ])
  })

  it('offers opening requests always in the repository, named with its host off github.com', () => {
    expect(choicesFor('create', 'git.acme.io/platform/api', 'github')).toEqual([
      'Allow for this session',
      'Always allow opening pull requests in git.acme.io/platform/api on this machine',
    ])
  })

  it.each(['merge', 'enable-auto-merge'] as const)(
    'offers %s at a head for this session only, and nothing without a head',
    (write) => {
      expect(choicesFor(write, `${REPOSITORY}#12@${HEAD}`, 'github')).toEqual([
        'Allow for this session, at this commit',
      ])
      expect(choicesFor(write, `${REPOSITORY}#12`, 'github')).toEqual([])
    },
  )

  it('offers turning auto-merge off for this session only', () => {
    expect(choicesFor('disable-auto-merge', `${REPOSITORY}#12`, 'github')).toEqual([
      'Allow for this session',
    ])
  })

  it.each(['approve', 'request-changes'] as const)('offers nothing beyond once for %s', (write) => {
    expect(choicesFor(write, `${REPOSITORY}#12`, 'github')).toEqual([])
  })

  it.each([
    ['merge', `${REPOSITORY}#12@${HEAD}`, 'Merge OpenWaggle/OpenWaggle #12 at ccccccc'],
    ['comment', `${REPOSITORY}#12`, 'Comment on OpenWaggle/OpenWaggle #12'],
    ['rerun-checks', `${REPOSITORY}#3`, 'Re-run checks on OpenWaggle/OpenWaggle #3'],
    ['create', 'git.acme.io/platform/api', 'Open a pull request in git.acme.io/platform/api'],
    ['close', 'git.acme.io/platform/api#9', 'Close git.acme.io/platform/api #9'],
  ] as const)('names a pull request %s in words under the question', (write, target, line) => {
    expect(ribbonTargetLine(pullRequestScopeKey(write, target, 'github'))).toBe(line)
  })

  it.each([
    [
      'merge',
      `gitlab.example.com/group/sub/project#12@${HEAD}`,
      'Merge gitlab.example.com/group/sub/project !12 at ccccccc',
    ],
    ['comment', 'gitlab.com/acme/app#3', 'Comment on gitlab.com/acme/app !3'],
    [
      'comment',
      'gitlab.example.com:8443/group/sub/project#7',
      'Comment on gitlab.example.com:8443/group/sub/project !7',
    ],
    ['create', 'gitlab.com/acme/app', 'Open a merge request in gitlab.com/acme/app'],
  ] as const)('names a GitLab %s in merge request words', (write, target, line) => {
    expect(ribbonTargetLine(pullRequestScopeKey(write, target, 'gitlab'))).toBe(line)
  })

  it('offers always allowing GitLab comments in merge request words', () => {
    expect(choicesFor('comment', 'gitlab.com/acme/app#3', 'gitlab')).toEqual([
      'Allow for this session',
      'Always allow comments on merge requests in gitlab.com/acme/app on this machine',
    ])
  })

  // pull-request-authorization.ts, worded(): it replaced `{noun}` and `{sign}` in the label after
  // the repository went in, so a path holding them read as words.
  it('leaves a {noun} or {sign} in a repository path as it is', () => {
    expect(
      ribbonTargetLine(pullRequestScopeKey('comment', 'gitlab.com/{noun}/{sign}#3', 'gitlab')),
    ).toBe('Comment on gitlab.com/{noun}/{sign} !3')
    expect(choicesFor('comment', 'gitlab.com/{noun}/app#3', 'gitlab')).toEqual([
      'Allow for this session',
      'Always allow comments on merge requests in gitlab.com/{noun}/app on this machine',
    ])
  })

  it('shows a pull request key that does not read as a write as it is', () => {
    const key = {
      ...pullRequestScopeKey('comment', `${REPOSITORY}#12`, 'github'),
      resource: 'odd:thing',
    }
    expect(ribbonTargetLine(key)).toBe('odd:thing · Change a pull request')
  })

  // agent-authorization-labels.ts: the fallback said "Change a pull request" for any requester.
  it('names a GitLab key that does not read as a write in merge request words', () => {
    const key = {
      ...pullRequestScopeKey('comment', 'gitlab.com/acme/app#3', 'gitlab'),
      resource: 'odd:thing',
    }
    expect(ribbonTargetLine(key)).toBe('odd:thing · Change a merge request')
  })
})

describe('queuedRequestCount', () => {
  it('counts every blocking request behind the one on screen', () => {
    expect(
      queuedRequestCount([
        interaction({ interactionId: 'a' }),
        interaction({ interactionId: 'b' }),
        interaction({ interactionId: 'c' }),
      ]),
    ).toBe(2)
  })

  it('includes custom requests, which occupy the same composer area', () => {
    expect(
      queuedRequestCount([
        interaction({ interactionId: 'a' }),
        interaction({ customType: 'x', interactionId: 'b', kind: 'custom' }),
      ]),
    ).toBe(1)
  })

  it('ignores notifications, which block nothing', () => {
    expect(
      queuedRequestCount([
        interaction({ interactionId: 'a' }),
        interaction({ interactionId: 'n', kind: 'notify' }),
      ]),
    ).toBe(0)
  })

  it('never reports a negative count for an empty list', () => {
    expect(queuedRequestCount([])).toBe(0)
  })
})

describe('isPromptInteraction', () => {
  it.each(['confirm', 'select', 'input', 'editor'] as const)('accepts %s', (kind) => {
    expect(isPromptInteraction(interaction({ kind }))).toBe(true)
  })

  it.each(['notify', 'custom'] as const)('rejects %s', (kind) => {
    expect(isPromptInteraction(interaction({ kind }))).toBe(false)
  })
})
