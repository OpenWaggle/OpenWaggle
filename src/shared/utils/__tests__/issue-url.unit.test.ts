import { describe, expect, it } from 'vitest'
import {
  canonicalIssueUrl,
  isIssueUrl,
  issueWebUrl,
  linkedIssueIdentityFromUrl,
  linkedIssueKey,
  parseIssueUrl,
} from '../issue-url'

describe('issue-url utilities', () => {
  it('parses GitHub, GitLab (nested + self-managed), and TanStack Source issue URLs', () => {
    const gh = parseIssueUrl('https://github.com/Acme/Widgets/issues/42#issuecomment-1')
    expect(gh).toEqual({
      tracker: 'github',
      host: 'github.com',
      owner: 'Acme',
      repository: 'Widgets',
      number: 42,
      url: 'https://github.com/Acme/Widgets/issues/42',
    })
    expect(canonicalIssueUrl('https://github.com/Acme/Widgets/issues/42?tab=1')).toBe(
      'https://github.com/Acme/Widgets/issues/42',
    )
    expect(isIssueUrl('https://github.com/Acme/Widgets/issues/42')).toBe(true)
    expect(isIssueUrl('https://github.com/Acme/Widgets/pull/42')).toBe(false)

    const gl = parseIssueUrl('https://gitlab.example.test/acme/sub/widgets/-/issues/17')
    expect(gl).toEqual({
      tracker: 'gitlab',
      host: 'gitlab.example.test',
      owner: 'acme/sub',
      repository: 'widgets',
      number: 17,
      url: 'https://gitlab.example.test/acme/sub/widgets/-/issues/17',
    })

    const src = parseIssueUrl('https://source.tanstack.com/@Acme/Widgets/issues/9')
    expect(src).toEqual({
      tracker: 'tanstack-source',
      host: 'source.tanstack.com',
      owner: 'Acme',
      repository: 'Widgets',
      number: 9,
      url: 'https://source.tanstack.com/@Acme/Widgets/issues/9',
    })
  })

  it('unifies linkedIssueKey across all URL path shapes and stays stable after configuring a host', () => {
    const gh = parseIssueUrl('https://github.com/Acme/Widgets/issues/42')
    const src = parseIssueUrl('https://source.tanstack.com/@Acme/Widgets/issues/9')
    const gl = parseIssueUrl('https://gitlab.example.test/Acme/Widgets/-/issues/17')
    if (!gh || !src || !gl) throw new Error('Expected parsed identities.')
    expect(linkedIssueKey(gh)).toBe('issue:github.com/acme/widgets#42')
    expect(linkedIssueKey(src)).toBe('issue:source.tanstack.com/acme/widgets#9')
    expect(linkedIssueKey(gl)).toBe('issue:gitlab.example.test/acme/widgets#17')

    const generic = parseIssueUrl('https://forge.example.test/Acme/Widgets/issues/12', () => null)
    const dash = parseIssueUrl('https://forge.example.test/Acme/Widgets/-/issues/12', () => null)
    const at = parseIssueUrl('https://forge.example.test/@Acme/Widgets/issues/12', () => null)
    if (!generic || !dash || !at) throw new Error('Expected parsed identities for all path shapes.')
    expect(linkedIssueKey(generic)).toBe('issue:forge.example.test/acme/widgets#12')
    expect(linkedIssueKey(dash)).toBe(linkedIssueKey(generic))
    expect(linkedIssueKey(at)).toBe(linkedIssueKey(generic))

    const gheAfter = parseIssueUrl(
      'https://forge.example.test/Acme/Widgets/issues/12',
      () => 'github',
    )
    const glAfter = parseIssueUrl(
      'https://forge.example.test/Acme/Widgets/issues/12',
      () => 'gitlab',
    )
    if (!gheAfter || !glAfter) throw new Error('Expected configured identities.')
    expect(linkedIssueKey(gheAfter)).toBe(linkedIssueKey(generic))
    expect(linkedIssueKey(glAfter)).toBe(linkedIssueKey(generic))
  })

  it('falls back to a plain link for unknown hosts and builds canonical web URLs', () => {
    const plain = linkedIssueIdentityFromUrl('https://tracker.example.test/browse/PROJ-123?foo=1')
    expect(plain).toEqual({
      tracker: null,
      host: 'tracker.example.test',
      owner: null,
      repository: null,
      number: null,
      url: 'https://tracker.example.test/browse/PROJ-123',
    })
    if (!plain) throw new Error('Expected plain link identity.')
    expect(linkedIssueKey(plain)).toBe('url:https://tracker.example.test/browse/PROJ-123')
    expect(
      issueWebUrl(
        { tracker: 'gitlab', host: 'gitlab.example.test', owner: 'acme', repository: 'widgets' },
        5,
      ),
    ).toBe('https://gitlab.example.test/acme/widgets/-/issues/5')
  })
  it('reads the GitLab addresses of a nested group on a self-managed host, whatever the issue type', () => {
    const expected = {
      tracker: 'gitlab',
      host: 'gitlab.example.test',
      owner: 'acme/platform',
      repository: 'widgets',
      number: 17,
      url: 'https://gitlab.example.test/acme/platform/widgets/-/issues/17',
    }
    for (const path of [
      '/acme/platform/widgets/-/issues/17',
      '/acme/platform/widgets/-/issues/17/',
      '/acme/platform/widgets/-/work_items/17',
      '/acme/platform/widgets/-/issues/incident/17',
      '/acme/platform/widgets/-/work_items/17#note_5',
    ]) {
      expect(parseIssueUrl(`https://gitlab.example.test${path}`), path).toEqual(expected)
    }
    expect(
      parseIssueUrl('https://gitlab.example.test:8443/acme/platform/widgets/-/work_items/17'),
    ).toMatchObject({ host: 'gitlab.example.test:8443', repository: 'widgets', number: 17 })

    const issue = parseIssueUrl('https://gitlab.example.test/acme/platform/widgets/-/issues/17')
    const workItem = parseIssueUrl(
      'https://gitlab.example.test/acme/platform/widgets/-/work_items/17',
    )
    if (!issue || !workItem) throw new Error('Expected both addresses to parse.')
    expect(linkedIssueKey(workItem)).toBe(linkedIssueKey(issue))
    // A group-level work item is no project issue.
    expect(isIssueUrl('https://gitlab.example.test/groups/acme/-/work_items/5')).toBe(false)
    expect(isIssueUrl('https://gitlab.example.test/acme/platform/widgets/-/work_items/x')).toBe(
      false,
    )
  })

  it('reads the older nested GitLab address only where the host is a configured GitLab host', () => {
    const address = 'https://gitlab.example.test/acme/platform/widgets/issues/17'

    expect(parseIssueUrl(address)).toBeNull()
    expect(parseIssueUrl(address, () => 'github')).toBeNull()
    expect(parseIssueUrl(address, () => 'gitlab')).toMatchObject({
      tracker: 'gitlab',
      owner: 'acme/platform',
      repository: 'widgets',
      number: 17,
      url: 'https://gitlab.example.test/acme/platform/widgets/-/issues/17',
    })
  })

  it('takes the tracker of a GitHub Enterprise or TanStack Source host from its configuration', () => {
    expect(parseIssueUrl('https://ghe.example.test/acme/widgets/issues/4', () => 'github')).toEqual(
      {
        tracker: 'github',
        host: 'ghe.example.test',
        owner: 'acme',
        repository: 'widgets',
        number: 4,
        url: 'https://ghe.example.test/acme/widgets/issues/4',
      },
    )
    expect(
      parseIssueUrl('https://forge.example.test/@acme/widgets/issues/4', () => 'tanstack-source'),
    ).toMatchObject({ tracker: 'tanstack-source', owner: 'acme', repository: 'widgets', number: 4 })
  })
})
