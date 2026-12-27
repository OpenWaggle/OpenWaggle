import { describe, expect, it } from 'vitest'
import { systemLine } from '../gitlab-driver-system-text'

/* gitlab-driver-system-text.ts: the marks GitLab adds to its own sentences, and only those. */

describe('a GitLab system note in Markdown', () => {
  // gitlab-driver-system-text.ts withoutGitlabMarks: `return template === undefined ? line : line.replace(template[0], template[1])`.
  it.each([
    ['marked this merge request as **draft**', 'marked this merge request as draft'],
    [
      'marked this merge request as **draft** from abc1234',
      'marked this merge request as draft from abc1234',
    ],
    [
      'changed target branch from `main` to `release/2.0`',
      'changed target branch from main to release/2.0',
    ],
    [
      'deleted the `next` branch. This merge request now targets the `main` branch',
      'deleted the next branch. This merge request now targets the main branch',
    ],
    ['restored source branch `feature/count`', 'restored source branch feature/count'],
    [
      'picked the changes into the branch [`stable`](/acme/tools/widgets/-/tree/stable) with commit abc1234',
      'picked the changes into the branch stable with commit abc1234',
    ],
    [
      'marked the checklist item **Update the docs** as completed',
      'marked the checklist item Update the docs as completed',
    ],
  ])('takes the marks GitLab adds off "%s"', (body, line) => {
    expect(systemLine(body)).toBe(line)
  })

  // gitlab-driver-system-text.ts withoutGitlabMarks: `GITLAB_MARKS.find(([pattern]) => pattern.test(line))`.
  it.each([
    'added ~"a**b**" label',
    'added ~"**urgent**" label',
    'changed milestone to %"`v1` launch"',
    'added ~"`code`" label',
  ])('keeps the marks of a name in "%s"', (body) => {
    expect(systemLine(body)).toBe(body)
  })
})
