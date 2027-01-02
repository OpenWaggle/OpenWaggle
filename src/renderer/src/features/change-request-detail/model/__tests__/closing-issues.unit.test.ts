import type { SourceControlRepositoryIdentity } from '@shared/types/change-request'
import { describe, expect, it } from 'vitest'
import { closingIssues } from '../closing-issues'

const GITHUB: SourceControlRepositoryIdentity = {
  provider: 'github',
  host: 'github.com',
  owner: 'acme',
  repository: 'widgets',
}
const GITLAB: SourceControlRepositoryIdentity = {
  provider: 'gitlab',
  host: 'gitlab.example.test',
  owner: 'acme/platform',
  repository: 'widgets',
}

describe('closingIssues', () => {
  it('reads each closing keyword and its issue, in the order the description writes them', () => {
    const body = 'Bound CLI calls.\n\nCloses #68, fixes #70 and Resolved: #9.'

    expect(closingIssues(body, GITHUB)).toEqual([
      { url: 'https://github.com/acme/widgets/issues/68', label: '#68' },
      { url: 'https://github.com/acme/widgets/issues/70', label: '#70' },
      { url: 'https://github.com/acme/widgets/issues/9', label: '#9' },
    ])
  })

  it('names the issue on a GitLab host by its /-/ address, across nested groups', () => {
    expect(closingIssues('Closes #90', GITLAB)).toEqual([
      { url: 'https://gitlab.example.test/acme/platform/widgets/-/issues/90', label: '#90' },
    ])
  })

  it('reads an issue of another repository, and an issue address on the same host', () => {
    const body =
      'Fixes acme/docs#57\nCloses https://github.com/acme/gadgets/issues/290\nFixes https://elsewhere.test/acme/x/issues/1'

    expect(closingIssues(body, GITHUB)).toEqual([
      { url: 'https://github.com/acme/docs/issues/57', label: 'acme/docs#57' },
      { url: 'https://github.com/acme/gadgets/issues/290', label: '#290' },
    ])
  })

  it('counts an issue once, and ignores a mention with no closing keyword, code and comments', () => {
    const body = [
      'See #1 and relates to #2.',
      'Closes #3, closes #3.',
      '<!-- Closes #4 -->',
      '```',
      'Closes #5',
      '```',
      'Closes #',
      'disclosed #6',
    ].join('\n')

    expect(closingIssues(body, GITHUB).map((issue) => issue.label)).toEqual(['#3'])
  })

  it('reads a keyword with a colon, and stays fast on a stranger’s long runs of spaces and openers', () => {
    expect(closingIssues('Closes: #7\nfixes:#8', GITHUB).map((issue) => issue.label)).toEqual([
      '#7',
      '#8',
    ])
    // Failed against `\\s*:?\\s+` and the unbounded comment stripper: seconds each in V8.
    for (const body of [`closes${' '.repeat(65_000)}x`, '<!--'.repeat(60_000)]) {
      const started = performance.now()
      expect(closingIssues(body, GITHUB)).toEqual([])
      expect(performance.now() - started).toBeLessThan(500)
    }
  })

  it('reads past a long leading comment or code block, and keeps what an unclosed opener leaves', () => {
    const template = `<!--${'x'.repeat(20_000)}-->\n\`\`\`\n${'y'.repeat(20_000)}\n\`\`\`\n`
    expect(closingIssues(`${template}Closes #5`, GITHUB).map((issue) => issue.label)).toEqual([
      '#5',
    ])
    expect(
      closingIssues('```\nCloses #6\n```\n<!-- fixes #7 -->\nfixes #8', GITHUB).map(
        (issue) => issue.label,
      ),
    ).toEqual(['#8'])
    // No closer after it: the opener stays and hides nothing, and a later span of the other kind is still hidden.
    expect(
      closingIssues('<!-- Closes #9 ```x``` fixes #10', GITHUB).map((issue) => issue.label),
    ).toEqual(['#9', '#10'])
    expect(
      closingIssues('```\nfixes #9\n<!-- fixes #10 -->\n fixes #11', GITHUB).map(
        (issue) => issue.label,
      ),
    ).toEqual(['#9', '#11'])
  })

  it('is empty for no description', () => {
    expect(closingIssues(null, GITHUB)).toEqual([])
    expect(closingIssues('', GITHUB)).toEqual([])
  })
})
