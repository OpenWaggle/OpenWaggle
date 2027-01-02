import { describe, expect, it } from 'vitest'
import { ISSUE_SEED_BODY_LIMIT, issueCloneRepository, issueWorkOnSeed } from '../issue-work-on'

const ISSUE = {
  number: 12,
  title: '  Widgets overflow  ',
  url: 'https://gitlab.example.test/acme/widgets/-/issues/12',
  body: 'The grid overflows\r\non narrow screens.',
}

describe('issueWorkOnSeed', () => {
  it('names the issue by number, title and address, then carries its description', () => {
    expect(issueWorkOnSeed(ISSUE)).toBe(
      'Work on #12 Widgets overflow: https://gitlab.example.test/acme/widgets/-/issues/12\n\nThe grid overflows\non narrow screens.',
    )
  })

  it('leaves out an empty description and the blank line before it', () => {
    expect(issueWorkOnSeed({ ...ISSUE, body: '  \n ' })).toBe(
      'Work on #12 Widgets overflow: https://gitlab.example.test/acme/widgets/-/issues/12',
    )
  })

  it('cuts a long description at a word and marks the cut', () => {
    const body = `${'word '.repeat(ISSUE_SEED_BODY_LIMIT)}tail`

    const excerpt = issueWorkOnSeed({ ...ISSUE, body }).split('\n\n')[1] ?? ''

    expect(excerpt.endsWith('word…')).toBe(true)
    expect(excerpt.length).toBeLessThanOrEqual(ISSUE_SEED_BODY_LIMIT + 1)
    expect(excerpt).not.toContain('tail')
  })

  it('cuts one unbroken run of text at the limit', () => {
    const excerpt = issueWorkOnSeed({ ...ISSUE, body: 'x'.repeat(ISSUE_SEED_BODY_LIMIT * 2) })
      .split('\n\n')
      .at(1)

    expect(excerpt).toBe(`${'x'.repeat(ISSUE_SEED_BODY_LIMIT)}…`)
  })

  it('keeps a description exactly at the limit whole', () => {
    const body = 'y'.repeat(ISSUE_SEED_BODY_LIMIT)

    expect(issueWorkOnSeed({ ...ISSUE, body }).endsWith(body)).toBe(true)
  })

  it('squeezes runs of blank lines', () => {
    expect(issueWorkOnSeed({ ...ISSUE, body: 'a\n\n\n\n\nb' }).endsWith('a\n\nb')).toBe(true)
  })
})

describe('issueCloneRepository', () => {
  it('splits owner and repository at the last slash, so GitLab groups stay in the owner', () => {
    expect(
      issueCloneRepository({
        tracker: 'gitlab',
        host: 'gitlab.example.test',
        repository: 'acme/tools/widgets',
      }),
    ).toEqual({
      provider: 'gitlab',
      host: 'gitlab.example.test',
      owner: 'acme/tools',
      repository: 'widgets',
    })
  })

  it('is null for a tracker OpenWaggle cannot clone from', () => {
    expect(
      issueCloneRepository({
        tracker: 'jira',
        host: 'jira.example.test',
        repository: 'acme/widgets',
      }),
    ).toBeNull()
  })

  it('is null for a repository without an owner', () => {
    expect(
      issueCloneRepository({ tracker: 'github', host: 'github.com', repository: 'widgets' }),
    ).toBeNull()
  })
})
