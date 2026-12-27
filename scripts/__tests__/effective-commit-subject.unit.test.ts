import { describe, expect, it } from 'vitest'
import { effectiveCommitMessage } from '../effective-commit-subject'

// Two squash commits on main whose subject was generated and whose body starts with the pull
// request title: 2a5d0aaa1 (#758) and 31422e876 (#752). The changelog and the commit policy read
// only the subject, so beta.59's entry left both out and Commit Policy failed on main.
const PR_758 = {
  subject: 'Merge pull request #758 from refs/pull/758/head',
  body: 'feat(providers): pause a Run on long provider waits, with Try again now and an automatic resume at the reset',
  parentCount: 1,
}
const PR_752 = {
  subject: 'Merge pull request #752 from refs/pull/752/head',
  body: 'fix(session-tree): open the Session Tree of a long session, and stop one failed sidebar panel from blocking the others\n',
  parentCount: 1,
}

describe('the effective subject of a commit', () => {
  it.each([
    {
      name: 'the pull request title of #758, linked to #758',
      commit: PR_758,
      expected: {
        subject:
          'feat(providers): pause a Run on long provider waits, with Try again now and an automatic resume at the reset (#758)',
        body: '',
      },
    },
    {
      name: 'the pull request title of #752, linked to #752',
      commit: PR_752,
      expected: {
        subject:
          'fix(session-tree): open the Session Tree of a long session, and stop one failed sidebar panel from blocking the others (#752)',
        body: '',
      },
    },
    {
      name: 'the title, with the rest of the body after it',
      commit: {
        ...PR_758,
        body: '\nfix(sdk): keep ids\n\nBREAKING CHANGE: ids are required.\n',
      },
      expected: {
        subject: 'fix(sdk): keep ids (#758)',
        body: 'BREAKING CHANGE: ids are required.',
      },
    },
    {
      name: 'a title that already names its pull request once',
      commit: { ...PR_758, body: 'fix: keep ids (#758)' },
      expected: { subject: 'fix: keep ids (#758)', body: '' },
    },
    {
      name: 'an invalid title as it is, for the policy to reject',
      commit: { ...PR_758, body: 'make things better' },
      expected: { subject: 'make things better (#758)', body: '' },
    },
  ])('is $name', ({ commit, expected }) => {
    expect(effectiveCommitMessage(commit)).toEqual(expected)
  })

  it.each([
    { name: 'an ordinary subject', commit: { ...PR_758, subject: 'fix: keep ids (#12)' } },
    { name: 'an empty body', commit: { ...PR_758, body: '' } },
    { name: 'a blank body', commit: { ...PR_758, body: '\n  \n' } },
    {
      name: 'mismatched pull request numbers',
      commit: { ...PR_758, subject: 'Merge pull request #758 from refs/pull/759/head' },
    },
    {
      name: 'a merge of a named branch',
      commit: { ...PR_758, subject: 'Merge pull request #758 from OpenWaggle/feature' },
    },
    { name: 'a true two-parent merge', commit: { ...PR_758, parentCount: 2 } },
    {
      name: 'text around the generated subject',
      commit: { ...PR_758, subject: 'Merge pull request #758 from refs/pull/758/head again' },
    },
  ])('is the commit subject for $name', ({ commit }) => {
    expect(effectiveCommitMessage(commit)).toEqual({ subject: commit.subject, body: commit.body })
  })
})
