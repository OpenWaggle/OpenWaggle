import { Schema } from '@shared/schema'
import type { ChangeRequestTarget } from '@shared/types/change-request-driver'
import type { ChangeRequestDiffFiles } from '@shared/types/change-request-hosted'
import type { ChangeRequestFileInput } from '../../../ports/change-request-driver'
import { type GitlabApi, mergeRequestPath } from './gitlab-api-client'
import { gitlabFailure } from './gitlab-api-failure'
import { ok, onRequest } from './gitlab-driver-context'
import {
  DiffEntrySchema,
  fileNotInDiff,
  foreignCursor,
  matchesFile,
  pageOfCursor,
  toDiffFile,
  toPatch,
} from './gitlab-driver-diffs'

/*
 * The diff at a pinned head, from the merge request's versions: GitLab keeps one version per push,
 * with its head and base and the whole diff. A read finds the version whose head is the pin (one
 * call, up to 100 versions) and reads that version (one call), so the list and a patch cost two
 * calls each. A pin GitLab keeps no version of answers `not-found`. A version's diff carries no
 * counts for a file it withheld, so that file counts zero.
 */

const VERSIONS_PAGE = 100
const FILES_PAGE = 100
/** Characters of a commit id a sentence shows. */
const SHORT_SHA = 12

const VersionsSchema = Schema.Array(
  Schema.Struct({ id: Schema.Number, head_commit_sha: Schema.String }),
)

const VersionSchema = Schema.Struct({ diffs: Schema.Array(DiffEntrySchema) })

async function versionDiffs(api: GitlabApi, target: ChangeRequestTarget, headCommit: string) {
  const path = `${mergeRequestPath(target.repository, target.number)}/versions`
  const versions = onRequest(
    target,
    await api.rest({ path, query: { per_page: VERSIONS_PAGE } }, VersionsSchema),
  )
  if (!versions.ok) return versions
  const version = versions.value.find((entry) => entry.head_commit_sha === headCommit)
  if (version === undefined) {
    return gitlabFailure(
      'not-found',
      `GitLab keeps no version of merge request !${target.number} at ${headCommit.slice(0, SHORT_SHA)}.`,
    )
  }
  const read = onRequest(target, await api.rest({ path: `${path}/${version.id}` }, VersionSchema))
  return read.ok ? ok(read.value.diffs) : read
}

export async function readDiffFilesAtCommit(
  api: GitlabApi,
  target: ChangeRequestTarget,
  input: { readonly headCommit: string; readonly cursor: string | null },
) {
  const page = pageOfCursor(input.cursor)
  if (page === null) return foreignCursor()
  const diffs = await versionDiffs(api, target, input.headCommit)
  if (!diffs.ok) return diffs
  const start = (page - 1) * FILES_PAGE
  const files: ChangeRequestDiffFiles = {
    files: diffs.value
      .slice(start, start + FILES_PAGE)
      .map((entry) => toDiffFile(entry, new Map())),
    nextCursor: start + FILES_PAGE < diffs.value.length ? String(page + 1) : null,
  }
  return ok(files)
}

export async function readFilePatchAtCommit(
  api: GitlabApi,
  target: ChangeRequestTarget,
  input: ChangeRequestFileInput & { readonly headCommit: string },
) {
  const diffs = await versionDiffs(api, target, input.headCommit)
  if (!diffs.ok) return diffs
  const entry = diffs.value.find((candidate) => matchesFile(candidate, input))
  return entry === undefined
    ? fileNotInDiff(
        input.path,
        `merge request !${target.number} at ${input.headCommit.slice(0, SHORT_SHA)}`,
      )
    : ok(toPatch(entry))
}
