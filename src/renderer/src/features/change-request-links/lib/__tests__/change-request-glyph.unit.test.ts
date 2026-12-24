import type { LinkedChangeRequestGlyph } from '@shared/types/linked-change-request'
import { GitMerge, GitPullRequest, GitPullRequestClosed, GitPullRequestDraft } from 'lucide-react'
import { describe, expect, it } from 'vitest'
import {
  changeRequestGlyphLabel,
  changeRequestNeedsMark,
  changeRequestNumberLabel,
  changeRequestSiteName,
  changeRequestStatePresentation,
} from '../change-request-glyph'

function glyph(overrides: Partial<LinkedChangeRequestGlyph> = {}) {
  const result: LinkedChangeRequestGlyph = {
    key: 'github:openwaggle/openwaggle#10482',
    url: 'https://github.com/OpenWaggle/OpenWaggle/pull/10482',
    provider: 'github',
    number: 10482,
    title: 'Sidebar glyph',
    state: 'open',
    failedChecks: 0,
    reviewDecision: null,
    watch: null,
    ...overrides,
  }
  return result
}

describe('change request glyph presentation', () => {
  it('draws each state with its own glyph and colour role', () => {
    expect(changeRequestStatePresentation('open')).toMatchObject({
      Icon: GitPullRequest,
      tone: 'text-success',
      word: 'Open',
    })
    expect(changeRequestStatePresentation('draft')).toMatchObject({
      Icon: GitPullRequestDraft,
      word: 'Draft',
    })
    expect(changeRequestStatePresentation('merged')).toMatchObject({
      Icon: GitMerge,
      tone: 'text-review',
      word: 'Merged',
    })
    expect(changeRequestStatePresentation('closed')).toMatchObject({
      Icon: GitPullRequestClosed,
      tone: 'text-error-text',
      word: 'Closed',
    })
    // The Host has not read it yet: a quiet glyph, never a guessed state.
    expect(changeRequestStatePresentation(null)).toMatchObject({
      tone: 'text-text-tertiary',
      word: 'Not read yet',
    })
  })

  it('writes the number as its provider does', () => {
    expect(changeRequestNumberLabel(glyph())).toBe('#10482')
    expect(changeRequestNumberLabel(glyph({ provider: 'gitlab', number: 212 }))).toBe('!212')
    expect(changeRequestNumberLabel(glyph({ provider: null, number: null }))).toBe('')
  })

  it('names the provider site, or the host of a plain link', () => {
    expect(changeRequestSiteName(glyph())).toBe('GitHub')
    expect(
      changeRequestSiteName(
        glyph({ provider: 'gitlab', url: 'https://gitlab.com/acme/app/-/merge_requests/7' }),
      ),
    ).toBe('GitLab')
    expect(
      changeRequestSiteName(
        glyph({ provider: 'tanstack-source', url: 'https://source.tanstack.com/@acme/app/pull/7' }),
      ),
    ).toBe('TanStack Source')
    expect(
      changeRequestSiteName(glyph({ provider: null, url: 'https://forge.example.com/pr/3' })),
    ).toBe('forge.example.com')
    expect(changeRequestSiteName(glyph({ provider: null, url: 'not a url' }))).toBe('the website')
  })

  it('names the host of a request whose path only looks like GitLab’s or TanStack Source’s', () => {
    expect(
      changeRequestSiteName(
        glyph({ provider: 'gitlab', url: 'https://git.acme.com/acme/app/-/merge_requests/7' }),
      ),
    ).toBe('git.acme.com')
    expect(
      changeRequestSiteName(
        glyph({ provider: 'tanstack-source', url: 'https://forge.acme.com/@acme/app/pull/7' }),
      ),
    ).toBe('forge.acme.com')
  })

  it('marks failed checks and requested changes, and nothing else', () => {
    expect(changeRequestNeedsMark(glyph())).toBe(false)
    expect(changeRequestNeedsMark(glyph({ failedChecks: null }))).toBe(false)
    expect(changeRequestNeedsMark(glyph({ reviewDecision: 'approved' }))).toBe(false)
    expect(changeRequestNeedsMark(glyph({ failedChecks: 2 }))).toBe(true)
    expect(changeRequestNeedsMark(glyph({ reviewDecision: 'changes-requested' }))).toBe(true)
  })

  it('neither marks nor counts the failed checks of a merged or closed request', () => {
    for (const state of ['merged', 'closed'] as const) {
      const finished = glyph({ state, failedChecks: 2 })
      expect(changeRequestNeedsMark(finished)).toBe(false)
      expect(changeRequestGlyphLabel(finished, 1)).toBe(`Pull request #10482, ${state}`)
    }
  })

  it('says in words what the colour and the mark show', () => {
    expect(changeRequestGlyphLabel(glyph(), 1)).toBe('Pull request #10482, open')
    expect(
      changeRequestGlyphLabel(glyph({ failedChecks: 2, reviewDecision: 'changes-requested' }), 3),
    ).toBe('Pull request #10482, open, 2 checks failed, changes requested, and 2 more linked')
    expect(
      changeRequestGlyphLabel(glyph({ provider: 'gitlab', number: 7, failedChecks: 1 }), 1),
    ).toBe('Merge request !7, open, 1 check failed')
    expect(changeRequestGlyphLabel(glyph({ state: 'merged' }), 2)).toBe(
      'Pull request #10482, merged, and 1 more linked',
    )
  })
})
