/**
 * The subject the release tooling reads for a commit. That is the commit's own subject, except for
 * one shape: a squash commit (one parent) whose subject is the generated
 * `Merge pull request #N from refs/pull/N/head`, with the same N twice, and whose body starts with
 * the pull request title. 2a5d0aaa1 (#758) and 31422e876 (#752) landed on main like that. For such a
 * commit the title stands in for the subject, linked to its pull request as a GitHub squash
 * subject is (`title (#N)`), and the rest of the body is the body.
 *
 * The changelog and the bump step (app-release-notes.ts, app-release-tree.ts) and the commit policy
 * (commit-policy-rules.ts) read commits through this, so they agree on what a commit says. A true
 * merge (two parents), any other generated subject, and an empty body keep their subject.
 *
 * Dependency-free on purpose: app-release-notes.ts loads it under Node's type stripping.
 */

const GENERATED_SQUASH_SUBJECT_PATTERN =
  /^Merge pull request #(?<number>[1-9]\d*) from refs\/pull\/\k<number>\/head$/u
const SQUASH_PARENT_COUNT = 1
const RECORD_SEPARATOR = '\u001e'
const FIELD_SEPARATOR = '\u001f'
/** The `git log` format {@link parseCommitLog} reads. */
export const COMMIT_LOG_FORMAT = `--format=%H${FIELD_SEPARATOR}%P${FIELD_SEPARATOR}%s${FIELD_SEPARATOR}%b${RECORD_SEPARATOR}`

export interface CommitMessage {
  readonly subject: string
  readonly body: string
  /** How many parents the commit has. A squash commit has one. */
  readonly parentCount: number
}

/** The pull request title in the body of a commit with the generated squash subject, or null. */
export function generatedSquashTitle(commit: CommitMessage) {
  if (commit.parentCount !== SQUASH_PARENT_COUNT) return null
  const number = GENERATED_SQUASH_SUBJECT_PATTERN.exec(commit.subject)?.groups?.number
  if (number === undefined) return null
  const [firstLine = '', ...rest] = commit.body.trimStart().split(/\r?\n/u)
  const title = firstLine.trim()
  if (title === '') return null
  const suffix = ` (#${number})`
  return {
    /** The pull request title, as the body's first line holds it. */
    title,
    /** The title linked to its pull request, as a GitHub squash subject is. */
    subject: title.endsWith(suffix) ? title : `${title}${suffix}`,
    body: rest.join('\n').trim(),
  }
}

/** The subject and body the release tooling reads for `commit`. */
export function effectiveCommitMessage(commit: CommitMessage) {
  const squash = generatedSquashTitle(commit)
  return squash === null
    ? { subject: commit.subject, body: commit.body }
    : { subject: squash.subject, body: squash.body }
}

export interface CommitLogEntry extends CommitMessage {
  readonly sha: string
}

/** The commits `git log` printed with {@link COMMIT_LOG_FORMAT}, in its order. */
export function parseCommitLog(log: string) {
  return log.split(RECORD_SEPARATOR).flatMap((record) => {
    const [sha = '', parents = '', subject = '', body = ''] = record.trim().split(FIELD_SEPARATOR)
    const commit: CommitLogEntry = {
      sha,
      subject,
      body,
      parentCount: parents.split(' ').filter(Boolean).length,
    }
    return sha === '' ? [] : [commit]
  })
}
