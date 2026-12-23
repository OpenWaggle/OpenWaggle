import fs from 'node:fs/promises'
import { describe, expect, it } from 'vitest'
import { validateConventionalCommits } from '../check-conventional-commits'
import { createRepository, git, writeAndCommit } from './commit-policy.test-harness'

/*
 * CI's `from` is the pull request's base.sha, the base's tip, which moves past the branch whenever
 * main gets a commit while the pull request waits. Subjects are judged from where the branch left
 * the base; the release-intent rules keep the whole range.
 */
describe('Conventional Commit policy on a moved base', () => {
  it('judges only the branch’s own commits once the base has moved past where it left', async () => {
    const { baseline, cwd } = await createRepository()
    try {
      // A squash merge on the base that kept GitHub's merge subject, as main has.
      const baseSquash = await writeAndCommit(
        cwd,
        'src/base.ts',
        'export {}\n',
        'Merge pull request #714 from refs/pull/714/head',
      )
      await git(cwd, ['checkout', '-b', 'feature'])
      const own = await writeAndCommit(cwd, 'src/feature.ts', 'export {}\n', 'fix(app): a fix')
      await git(cwd, ['checkout', 'main'])
      const advancedBaseRef = await writeAndCommit(cwd, 'docs/notes.md', 'notes\n', 'docs: notes')

      const result = await validateConventionalCommits({
        baseline,
        cwd,
        from: advancedBaseRef,
        to: own,
      })

      expect(result.violations).toEqual([])
      expect(result.subjectFrom).toBe(baseSquash)
    } finally {
      await fs.rm(cwd, { force: true, recursive: true })
    }
  })

  it('still judges a moved base’s branch commit that breaks the policy', async () => {
    const { baseline, cwd } = await createRepository()
    try {
      await git(cwd, ['checkout', '-b', 'feature'])
      const own = await writeAndCommit(cwd, 'src/feature.ts', 'export {}\n', 'add a feature')
      await git(cwd, ['checkout', 'main'])
      const advancedBaseRef = await writeAndCommit(cwd, 'docs/notes.md', 'notes\n', 'docs: notes')

      const result = await validateConventionalCommits({
        baseline,
        cwd,
        from: advancedBaseRef,
        to: own,
      })

      expect(result.violations).toEqual([
        `${own}: "add a feature" is not an allowed Conventional Commit subject.`,
      ])
    } finally {
      await fs.rm(cwd, { force: true, recursive: true })
    }
  })

  it('still demands release intent for a moved base’s branch package change', async () => {
    const { baseline, cwd } = await createRepository()
    try {
      await git(cwd, ['checkout', '-b', 'feature'])
      const own = await writeAndCommit(
        cwd,
        'packages/extension-sdk/index.ts',
        'export const v = 2\n',
        'docs(extension-sdk): describe v2',
      )
      await git(cwd, ['checkout', 'main'])
      const advancedBaseRef = await writeAndCommit(cwd, 'docs/notes.md', 'notes\n', 'docs: notes')

      const result = await validateConventionalCommits({
        baseline,
        cwd,
        from: advancedBaseRef,
        to: own,
        prTitle: 'docs(extension-sdk): describe v2',
      })

      expect(result.violations).toContain(
        'Pull request title "docs(extension-sdk): describe v2" changes a publishable package but would not create a Release Please version bump.',
      )
    } finally {
      await fs.rm(cwd, { force: true, recursive: true })
    }
  })

  it('judges subjects from the baseline when the base forked before it', async () => {
    const { baseline, cwd } = await createRepository()
    try {
      const own = await writeAndCommit(cwd, 'src/feature.ts', 'export {}\n', 'fix(app): a fix')
      // A `from` on a line that left history before the policy's baseline.
      await git(cwd, ['checkout', '-b', 'old-line', `${baseline}~1`])
      const oldLine = await writeAndCommit(cwd, 'docs/old.md', 'old\n', 'docs: old line')
      await git(cwd, ['checkout', 'main'])

      const result = await validateConventionalCommits({ baseline, cwd, from: oldLine, to: own })

      expect(result.effectiveFrom).toBe(baseline)
      expect(result.subjectFrom).toBe(baseline)
      expect(result.violations).toEqual([])
    } finally {
      await fs.rm(cwd, { force: true, recursive: true })
    }
  })
})
