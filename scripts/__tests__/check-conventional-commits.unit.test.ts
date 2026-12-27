import { describe, expect, it } from 'vitest'
import { validateConventionalCommitSubjects } from '../check-conventional-commits'

describe('Conventional Commit policy', () => {
  it('accepts allowed scoped and breaking commit subjects', () => {
    const violations = validateConventionalCommitSubjects([
      {
        body: 'BREAKING CHANGE: extension manifests now require an id.',
        changedPaths: ['packages/extension-sdk/src/manifest.ts'],
        hash: 'a1b2c3d4',
        parentHashes: ['parent'],
        subject: 'feat(extension-sdk)!: require extension ids',
      },
      {
        body: '',
        changedPaths: ['.github/workflows/ci.yml'],
        hash: 'e5f6a7b8',
        parentHashes: ['parent'],
        subject: 'ci(release): dispatch validation for release pull requests',
      },
      {
        body: '',
        changedPaths: ['packages/extension-sdk/src/manifest.ts'],
        hash: 'c9d0e1f2',
        parentHashes: ['parent'],
        subject: 'revert(extension-sdk): restore optional extension ids',
      },
      {
        /*
         * `perf` is part of the Conventional Commits set and was missing from the allowed
         * types, so a legitimately named performance commit was rejected. It deliberately
         * does NOT carry package release intent (that stays feat/fix/revert), so a perf
         * commit touching a package still has to be accompanied by an intent-bearing title.
         */
        body: '',
        changedPaths: ['src/renderer/src/features/session-tree/lib/session-tree-filter.ts'],
        hash: 'b3c4d5e6',
        parentHashes: ['parent'],
        subject: 'perf(session-tree): single-pass filtering',
      },
    ])

    expect(violations).toEqual([])
  })

  it('reports invalid authored subjects with the commit hash', () => {
    const violations = validateConventionalCommitSubjects([
      {
        body: '',
        changedPaths: ['scripts/check-conventional-commits.ts'],
        hash: 'a1b2c3d4',
        parentHashes: ['parent'],
        subject: 'Implement commit validation',
      },
    ])

    expect(violations).toEqual([
      'a1b2c3d4: "Implement commit validation" is not an allowed Conventional Commit subject.',
    ])
  })

  it('only exempts generated merge subjects that do not affect publishable packages', () => {
    const violations = validateConventionalCommitSubjects([
      {
        body: '',
        changedPaths: ['src/main/index.ts'],
        hash: 'a1b2c3d4',
        parentHashes: ['first-parent', 'second-parent'],
        subject: 'Merge pull request #123 from OpenWaggle/release-please--branches--main',
      },
      {
        body: 'This reverts commit 0123456789012345678901234567890123456789.',
        changedPaths: ['src/main/index.ts'],
        hash: 'e5f6a7b8',
        parentHashes: ['parent'],
        subject: 'Revert "feat(extension-sdk): publish extension manifests"',
      },
      {
        body: '',
        changedPaths: ['packages/extension-sdk/src/manifest.ts'],
        hash: 'c9d0e1f2',
        parentHashes: ['first-parent', 'second-parent'],
        subject: 'Merge pull request #124 from OpenWaggle/package-change',
      },
    ])

    expect(violations).toEqual([
      'e5f6a7b8: "Revert \\"feat(extension-sdk): publish extension manifests\\"" is not an allowed Conventional Commit subject.',
      'c9d0e1f2: "Merge pull request #124 from OpenWaggle/package-change" affects a publishable package and must carry explicit Conventional Commit release intent.',
    ])
  })

  describe('a squash commit titled "Merge pull request #N from refs/pull/N/head"', () => {
    function squash(input: {
      readonly body: string
      readonly number?: string
      readonly subjectNumber?: string
      readonly changedPaths?: readonly string[]
      readonly parentHashes?: readonly string[]
    }) {
      const number = input.number ?? '758'
      return {
        body: input.body,
        changedPaths: input.changedPaths ?? ['src/main/index.ts'],
        hash: 'a1b2c3d4',
        parentHashes: input.parentHashes ?? ['parent'],
        subject: `Merge pull request #${number} from refs/pull/${input.subjectNumber ?? number}/head`,
      }
    }
    const SDK = ['packages/extension-sdk/src/manifest.ts']

    // 2a5d0aaa1 and 31422e876 on main: Commit Policy failed for the generated subject.
    it.each([
      {
        name: '#758 on main',
        commit: squash({
          body: 'feat(providers): pause a Run on long provider waits, with Try again now and an automatic resume at the reset',
        }),
      },
      {
        name: '#752 on main',
        commit: squash({
          number: '752',
          body: 'fix(session-tree): open the Session Tree of a long session, and stop one failed sidebar panel from blocking the others\n',
        }),
      },
      {
        name: 'a breaking title outside packages',
        commit: squash({ body: 'feat(cli)!: rename the flags' }),
      },
      {
        name: 'a package change whose title Release Please reads as a release',
        commit: squash({
          body: 'fix(extension-sdk): keep ids\n\nBREAKING CHANGE: ids are required.',
          changedPaths: SDK,
        }),
      },
    ])('accepts $name by its pull request title', ({ commit }) => {
      expect(validateConventionalCommitSubjects([commit])).toEqual([])
    })

    it.each([
      {
        name: 'an invalid pull request title',
        commit: squash({ body: 'make things better' }),
        violation:
          'a1b2c3d4: "Merge pull request #758 from refs/pull/758/head" is not an allowed Conventional Commit subject, and neither is its pull request title "make things better".',
      },
      {
        name: 'an empty body',
        commit: squash({ body: '' }),
        violation:
          'a1b2c3d4: "Merge pull request #758 from refs/pull/758/head" is not an allowed Conventional Commit subject.',
      },
      {
        name: 'mismatched pull request numbers',
        commit: squash({ subjectNumber: '759', body: 'fix: keep ids' }),
        violation:
          'a1b2c3d4: "Merge pull request #758 from refs/pull/759/head" is not an allowed Conventional Commit subject.',
      },
      {
        name: 'a true two-parent merge of a package change',
        commit: squash({
          body: 'fix(extension-sdk): keep ids',
          changedPaths: SDK,
          parentHashes: ['first-parent', 'second-parent'],
        }),
        violation:
          'a1b2c3d4: "Merge pull request #758 from refs/pull/758/head" affects a publishable package and must carry explicit Conventional Commit release intent.',
      },
      {
        name: 'a package change without release intent',
        commit: squash({ body: 'docs(extension-sdk): explain ids', changedPaths: SDK }),
        violation:
          'a1b2c3d4: "Merge pull request #758 from refs/pull/758/head" affects a publishable package, so its pull request title "docs(extension-sdk): explain ids" must carry explicit Conventional Commit release intent (feat, fix or revert).',
      },
      {
        // Release Please splits the body off only before a header without `!`, so it drops the commit.
        name: 'a package change with a breaking `!` title',
        commit: squash({ body: 'feat(extension-sdk)!: require ids', changedPaths: SDK }),
        violation:
          'a1b2c3d4: "Merge pull request #758 from refs/pull/758/head" affects a publishable package, and Release Please does not read its pull request title "feat(extension-sdk)!: require ids" from the commit body. Write the breaking change as a "BREAKING CHANGE:" footer under a title without "!", or merge it with the title as its subject.',
      },
    ])('rejects $name', ({ commit, violation }) => {
      expect(validateConventionalCommitSubjects([commit])).toEqual([violation])
    })
  })
})
