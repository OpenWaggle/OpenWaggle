import { describe, expect, it } from 'vitest'
import { resolveExternalWebLinkOrigin } from '../favicon'
import { resolveConfiguredSourceControlProvider, resolveWebsiteBrandIcon } from '../link-brand-icon'

describe('resolveWebsiteBrandIcon', () => {
  it.each([
    ['https://github.com/OpenWaggle/OpenWaggle/pull/787', 'github'],
    ['https://acme.ghe.com/org/repo/pull/12', 'github'],
    ['https://gitlab.com/acme/repo/-/merge_requests/413', 'gitlab'],
    ['https://gitlab.company.internal/team/app/-/merge_requests/413', 'gitlab'],
    ['https://git.corp.example/team/app/-/merge_requests/413', 'gitlab'],
    ['https://git.corp.example/team/app/-/issues/99', 'gitlab'],
    ['https://source.tanstack.com/@OpenWaggle/OpenWaggle/pull/784', 'tanstack-source'],
    ['https://bitbucket.org/acme/app/pull-requests/5', 'bitbucket'],
    ['https://bitbucket.company.internal/projects/APP/repos/web', 'bitbucket'],
    ['https://acme.atlassian.net/browse/VOY-1747', 'jira'],
    ['https://acme.atlassian.net/jira/software/projects/VOY/boards/1', 'jira'],
    ['https://jira.company.internal/browse/VOY-1747', 'jira'],
    ['https://issues.company.com/browse/VOY-1747', 'jira'],
    ['https://company.com/jira/browse/VOY-1747', 'jira'],
    ['https://acme.atlassian.net/wiki/spaces/ENG/pages/123', 'confluence'],
    ['https://confluence.company.internal/display/ENG/Runbook', 'confluence'],
    ['https://wiki.company.internal/pages/viewpage.action?pageId=1', 'confluence'],
    ['https://wiki.company.internal/wiki/spaces/ENG/pages/9', 'confluence'],
    ['https://linear.app/openwaggle/issue/OW-42', 'linear'],
    ['https://www.notion.so/Roadmap-123', 'notion'],
    ['https://acme.notion.site/Spec-123', 'notion'],
    ['https://www.figma.com/design/abc/UI', 'figma'],
    ['https://acme.slack.com/archives/C123/p456', 'slack'],
  ] as const)('resolves %s to %s', (href, expected) => {
    expect(resolveWebsiteBrandIcon(href)).toBe(expected)
  })

  it.each([
    'https://tanstack.com/router',
    'https://docs.example.com/guide',
    'http://localhost:5173/dashboard',
    'https://shop.example.com/browse/SKU-123',
    'https://docs.example.com/wiki/spaces/ENG/pages/1',
    'https://issues.company.com/browse/not-a-jira-key',
    'https://acme.atlassian.net/other',
    'mailto:dev@example.com',
    'not a url',
  ])('returns null for unrecognized or non-brand link %s', (href) => {
    expect(resolveWebsiteBrandIcon(href)).toBeNull()
  })

  it('prefers an explicit configured source-control provider over URL heuristics', () => {
    expect(resolveWebsiteBrandIcon('https://code.internal/team/repo/pulls/12', 'gitlab')).toBe(
      'gitlab',
    )
    expect(
      resolveWebsiteBrandIcon('https://code.internal/team/repo/pull/12', 'tanstack-source'),
    ).toBe('tanstack-source')
  })
})

describe('resolveConfiguredSourceControlProvider', () => {
  it('checks user choices, detected providers, and approved project declarations in order', () => {
    const settings = {
      sourceControlHostProviders: {
        'git.acme.internal': 'gitlab' as const,
        'git.override.internal': 'unsupported' as const,
      },
      sourceControlDetectedHostProviders: {
        'git.detected.internal': 'gitlab' as const,
        'git.override.internal': 'gitlab' as const,
      },
      sourceControlProjectDeclarations: {
        '/repo': {
          approved: {
            'code.declared.internal': 'github' as const,
            'git.override.internal': 'github' as const,
          },
        },
      },
    }

    expect(resolveConfiguredSourceControlProvider('git.acme.internal', settings)).toBe('gitlab')
    expect(resolveConfiguredSourceControlProvider('git.acme.internal:8443', settings)).toBe(
      'gitlab',
    )
    expect(resolveConfiguredSourceControlProvider('git.detected.internal', settings)).toBe('gitlab')
    expect(resolveConfiguredSourceControlProvider('code.declared.internal', settings)).toBe(
      'github',
    )
    // An explicit `unsupported` user override suppresses detected and project-declared entries.
    expect(resolveConfiguredSourceControlProvider('git.override.internal', settings)).toBeNull()
  })
})

describe('resolveExternalWebLinkOrigin', () => {
  it('extracts lowercase scheme and host:port for http and https URLs only', () => {
    expect(resolveExternalWebLinkOrigin('HTTPS://GitLab.Company.Internal:8443/team/repo')).toBe(
      'https://gitlab.company.internal:8443',
    )
    expect(resolveExternalWebLinkOrigin('http://localhost:5173/app?tab=1')).toBe(
      'http://localhost:5173',
    )
    expect(resolveExternalWebLinkOrigin('file:///etc/passwd')).toBeNull()
  })
})
