/** The subject and release-intent rules of the Conventional Commit policy (check-conventional-commits.ts). */
import type { CommitSubject } from './commit-subjects'
import { generatedSquashTitle } from './effective-commit-subject'
import { parseReleaseCommits } from './package-release-version'

const CONVENTIONAL_COMMIT_SUBJECT_PATTERN =
  /^(?:feat|fix|docs|test|chore|refactor|perf|ci|build|revert)(?:\([^()\r\n]+\))?!?: \S.*$/
const PACKAGE_RELEASE_INTENT_PATTERN =
  /^(?:(?:feat|fix|revert)(?:\([^()\r\n]+\))?!?: \S.*|chore\(main\): release \S.*)$/
/** The published npm surface. */
const PUBLISHABLE_PATH_PREFIX = 'packages/'

export function isConventionalCommitSubject(subject: string) {
  return CONVENTIONAL_COMMIT_SUBJECT_PATTERN.test(subject)
}

export function hasPackageReleaseIntent(title: string) {
  return PACKAGE_RELEASE_INTENT_PATTERN.test(title)
}

export function affectsPublishablePackage(commit: CommitSubject) {
  return commit.changedPaths.some((changedPath) => changedPath.startsWith(PUBLISHABLE_PATH_PREFIX))
}

/**
 * Whether Release Please reads `title` from the commit's message. For the generated squash subject
 * it splits the body off at a blank line before a Conventional Commit header, but its split skips a
 * header with `!`, and then it drops the whole commit, so the package would not be released.
 */
function releasePleaseReadsTitle(commit: CommitSubject, title: string) {
  const message = `${commit.subject}\n\n${commit.body}`
  return parseReleaseCommits([{ hash: commit.hash, message }]).some(
    (parsed) => parsed.message === title,
  )
}

/**
 * The violations of a squash commit whose subject was generated
 * (`Merge pull request #N from refs/pull/N/head`), or null for any other commit. Such a commit is
 * judged by the pull request title on its body's first line, as the changelog reads it
 * (effective-commit-subject.ts). When it changes a publishable package, the title must carry the
 * release intent a pull request title needs, in a form Release Please reads.
 */
export function squashTitleViolations(commit: CommitSubject) {
  const title = generatedSquashTitle({
    subject: commit.subject,
    body: commit.body,
    parentCount: commit.parentHashes.length,
  })?.title
  if (title === undefined) return null
  const subject = JSON.stringify(commit.subject)
  const quotedTitle = JSON.stringify(title)
  if (!isConventionalCommitSubject(title)) {
    return [
      `${commit.hash}: ${subject} is not an allowed Conventional Commit subject, and neither is its pull request title ${quotedTitle}.`,
    ]
  }
  if (!affectsPublishablePackage(commit)) return []
  if (!hasPackageReleaseIntent(title)) {
    return [
      `${commit.hash}: ${subject} affects a publishable package, so its pull request title ${quotedTitle} must carry explicit Conventional Commit release intent (feat, fix or revert).`,
    ]
  }
  return releasePleaseReadsTitle(commit, title)
    ? []
    : [
        `${commit.hash}: ${subject} affects a publishable package, and Release Please does not read its pull request title ${quotedTitle} from the commit body. Write the breaking change as a "BREAKING CHANGE:" footer under a title without "!", or merge it with the title as its subject.`,
      ]
}
