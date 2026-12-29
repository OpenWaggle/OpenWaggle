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
})
