import { Schema } from '@shared/schema'
import type { ChangeRequestTarget } from '@shared/types/change-request-driver'
import type {
  ChangeRequestDiffFiles,
  ChangeRequestFilePatch,
} from '@shared/types/change-request-hosted'
import type { ChangeRequestFileInput } from '../../../ports/change-request-driver'
import type { GithubCompareKey, GithubCompares } from './github-driver-compares'
import { type GithubSession, ok, repoPath } from './github-driver-context'
import { driverFailure } from '../change-request-driver-support'
import { FileSchema, toDiffFile } from './github-driver-files'

/*
 * The diff of a pull request's base against a head commit the person saw, not the current head
 * (issue #702 story 43, ADR 0108). GitHub's compare answers the changed files of base...commit
 * on its first page only, up to 300 of them, so this diff has one page. The list and every patch
 * read one shared comparison (github-driver-compares.ts): the request's base for a minute, since
 * its branch moves, and the base commit for good.
 */

/** GitHub's own limit of a comparison's file list. */
const MAX_COMPARE_FILES = 300

const BaseSchema = Schema.Struct({ base: Schema.Struct({ sha: Schema.String }) })
const CompareFilesSchema = Schema.Struct({ files: Schema.optionalKey(Schema.Array(FileSchema)) })

function compareKey(
  session: GithubSession,
  target: ChangeRequestTarget,
  base: string,
  head: string,
) {
  const key: GithubCompareKey = {
    source: session.credential.source,
    account: session.credential.account,
    host: session.host,
    owner: target.repository.owner,
    repository: target.repository.repository,
    base,
    head,
  }
  return key
}

async function readCompare(
  session: GithubSession,
  target: ChangeRequestTarget,
  baseCommit: string,
  headCommit: string,
) {
  // Three dots: from the merge base, as the pull request's own diff is.
  const compare = await session.rest({
    path: `${repoPath(target.repository)}/compare/${baseCommit}...${headCommit}`,
    query: { per_page: 1 },
    schema: CompareFilesSchema,
  })
  if (!compare.ok) return compare
  return ok(compare.value.data.files ?? [])
}

/** The files of the request's base against `headCommit`, as GitHub's diff shows them. */
function comparedFiles(
  session: GithubSession,
  target: ChangeRequestTarget,
  headCommit: string,
  compares: GithubCompares,
) {
  const requestBase = `pull/${String(target.number)}/base`
  return compares.files(compareKey(session, target, requestBase, headCommit), async () => {
    const pull = await session.rest({
      path: `${repoPath(target.repository)}/pulls/${target.number}`,
      schema: BaseSchema,
    })
    if (!pull.ok) return pull
    const baseCommit = pull.value.data.base.sha
    return compares.files(compareKey(session, target, baseCommit, headCommit), () =>
      readCompare(session, target, baseCommit, headCommit),
    )
  })
}

async function readDiffFilesAtCommit(
  session: GithubSession,
  target: ChangeRequestTarget,
  input: { readonly headCommit: string; readonly cursor: string | null },
  compares: GithubCompares,
) {
  if (input.cursor !== null) {
    return driverFailure('invalid-target', 'The file list cursor is not one this list gave out.')
  }
  const files = await comparedFiles(session, target, input.headCommit, compares)
  if (!files.ok) return files
  const value: ChangeRequestDiffFiles = { files: files.value.map(toDiffFile), nextCursor: null }
  return ok(value)
}

async function readFilePatchAtCommit(
  session: GithubSession,
  target: ChangeRequestTarget,
  input: ChangeRequestFileInput & { readonly headCommit: string },
  compares: GithubCompares,
) {
  const files = await comparedFiles(session, target, input.headCommit, compares)
  if (!files.ok) return files
  const file = files.value.find((entry) => entry.filename === input.path)
  if (file !== undefined) {
    const patch: ChangeRequestFilePatch = {
      path: file.filename,
      patch: file.patch ?? '',
      truncated: file.patch === undefined,
    }
    return ok(patch)
  }
  return files.value.length < MAX_COMPARE_FILES
    ? driverFailure('not-found', `The pull request does not change ${input.path} at that commit.`)
    : driverFailure(
        'unknown',
        `${input.path} is not among the first ${MAX_COMPARE_FILES} changed files GitHub compares. Open the file on GitHub to see its patch.`,
      )
}

/** The driver's two reads of a diff at a commit, over one driver's comparisons. */
export function filesAtCommitReads(compares: GithubCompares) {
  return {
    diffFiles: (
      session: GithubSession,
      target: ChangeRequestTarget,
      input: { readonly headCommit: string; readonly cursor: string | null },
    ) => readDiffFilesAtCommit(session, target, input, compares),
    filePatch: (
      session: GithubSession,
      target: ChangeRequestTarget,
      input: ChangeRequestFileInput & { readonly headCommit: string },
    ) => readFilePatchAtCommit(session, target, input, compares),
  }
}
