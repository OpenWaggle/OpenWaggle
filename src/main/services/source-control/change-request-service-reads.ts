import type {
  ChangeRequestActivity,
  ChangeRequestLabelCandidates,
  ChangeRequestReviewerCandidates,
} from '@shared/types/change-request-conversation'
import type { ChangeRequestOutcome, ChangeRequestTarget } from '@shared/types/change-request-driver'
import type {
  ChangeRequestCheckLog,
  ChangeRequestChecks,
  ChangeRequestCommits,
  ChangeRequestDetail,
  ChangeRequestDiffFiles,
  ChangeRequestFileContents,
  ChangeRequestFilePatch,
  ChangeRequestSummary,
  ChangeRequestViewedFiles,
  ChangeRequestViewerPermissions,
} from '@shared/types/change-request-hosted'
import type { ChangeRequestImage } from '@shared/types/change-request-page'
import type {
  ChangeRequestCheckLogInput,
  ChangeRequestDriver,
  ChangeRequestFileInput,
} from '../../ports/change-request-driver'
import type {
  ChangeRequestReadOptions,
  ChangeRequestValueVersion,
} from './change-request-service-cache'
import {
  type ChangeRequestRead,
  type ChangeRequestServiceCore,
  changeRequestVersion,
  isPrepared,
  readThrough,
  requestScope,
  sectionKey,
} from './change-request-service-core'
import type { ChangeRequestCapabilityFlag } from './change-request-service-registry'

/*
 * The service's reads of one change request: cached per section, shared while in flight, and
 * dropped by any write to that request. A section whose new answer differs from the one it
 * replaces tells the request's subscribers.
 */

type RequestCall<T, P> = (
  driver: ChangeRequestDriver,
  target: ChangeRequestTarget,
  parameter: P,
) => Promise<ChangeRequestOutcome<T>> | undefined

interface RequestSectionSpec<T, P> {
  readonly section: string
  /** Completes "OpenWaggle cannot … on <host>." */
  readonly operation: string
  readonly flag: ChangeRequestCapabilityFlag | null
  /** What the parameter contributes to the cache key. */
  readonly keyOf: (parameter: P) => readonly unknown[]
  readonly call: RequestCall<T, P>
  readonly versionOf?: ChangeRequestValueVersion<T>
  /** What read listeners hear of a driver's answer, for a summary, a detail or the checks. */
  readonly observe?: (value: T, target: ChangeRequestTarget) => ChangeRequestRead
}

/** One cached section of a request, read with a parameter (a path, a cursor, a query). */
function requestSection<T, P>(core: ChangeRequestServiceCore, spec: RequestSectionSpec<T, P>) {
  const cache = core.sectionCache<T>(spec.versionOf ?? null)
  const observe = spec.observe
  return (target: ChangeRequestTarget, parameter: P, options: ChangeRequestReadOptions = {}) => {
    const prepared = core.prepareRequest(target, spec.operation, spec.flag)
    if (!isPrepared(prepared)) return Promise.resolve<ChangeRequestOutcome<T>>(prepared)
    const scope = requestScope(target)
    return readThrough(cache, prepared, target, {
      key: sectionKey(scope, spec.section, spec.keyOf(parameter)),
      scope,
      options,
      load: async () => {
        const outcome = await core.invoke(
          prepared,
          target.repository.host,
          spec.operation,
          (driver) => spec.call(driver, target, parameter),
        )
        if (outcome.ok && observe) core.reportRead(observe(outcome.value, target))
        return outcome
      },
      onChanged: () => core.notify(target, 'read-changed'),
    })
  }
}

/** One cached section of a request that takes no parameter. */
function plainSection<T>(
  core: ChangeRequestServiceCore,
  section: string,
  operation: string,
  flag: ChangeRequestCapabilityFlag | null,
  call: (
    driver: ChangeRequestDriver,
    target: ChangeRequestTarget,
  ) => Promise<ChangeRequestOutcome<T>> | undefined,
  extra: Pick<RequestSectionSpec<T, null>, 'versionOf' | 'observe'> = {},
) {
  const read = requestSection<T, null>(core, {
    section,
    operation,
    flag,
    keyOf: () => [],
    call: (driver, target) => call(driver, target),
    ...extra,
  })
  return (target: ChangeRequestTarget, options: ChangeRequestReadOptions = {}) =>
    read(target, null, options)
}

function fileKey(file: ChangeRequestFileInput) {
  return [file.path, file.previousPath ?? null]
}

/** `diffAtCommit`: the diff of the base against a named head, keyed by that commit (story 43). */
function diffAtCommitReads(core: ChangeRequestServiceCore) {
  return {
    diffFilesAtCommit: requestSection<
      ChangeRequestDiffFiles,
      { readonly headCommit: string; readonly cursor: string | null }
    >(core, {
      section: 'diff-files-at-commit',
      operation: 'read the changed files at a commit',
      flag: 'diffAtCommit',
      keyOf: ({ headCommit, cursor }) => [headCommit, cursor],
      call: (driver, target, input) => driver.diffFilesAtCommit?.(target, input),
    }),
    filePatchAtCommit: requestSection<
      ChangeRequestFilePatch,
      ChangeRequestFileInput & { readonly headCommit: string }
    >(core, {
      section: 'file-patch-at-commit',
      operation: 'read a file diff at a commit',
      flag: 'diffAtCommit',
      keyOf: (file) => [file.headCommit, ...fileKey(file)],
      call: (driver, target, file) => driver.filePatchAtCommit?.(target, file),
    }),
  }
}

/**
 * `images`: one image of the description or a comment. Not cached here: an image outgrows a
 * section's share, and the driver keeps the images it read (ADR 0108).
 */
function readImage(core: ChangeRequestServiceCore) {
  const operation = 'show images'
  return (
    target: ChangeRequestTarget,
    input: { readonly source: string; readonly subjectId: string | null },
  ) => {
    const prepared = core.prepareRequest(target, operation, 'images')
    if (!isPrepared(prepared)) {
      return Promise.resolve<ChangeRequestOutcome<ChangeRequestImage>>(prepared)
    }
    return core.invoke(prepared, target.repository.host, operation, (driver) =>
      driver.image?.(target, input),
    )
  }
}

export function createChangeRequestReads(core: ChangeRequestServiceCore) {
  return {
    summary: plainSection<ChangeRequestSummary>(
      core,
      'summary',
      'read change requests',
      null,
      (driver, target) => driver.summary(target),
      { versionOf: changeRequestVersion, observe: (value) => ({ kind: 'summary', value }) },
    ),
    detail: plainSection<ChangeRequestDetail>(
      core,
      'detail',
      'read change requests',
      null,
      (driver, target) => driver.detail(target),
      { versionOf: changeRequestVersion, observe: (value) => ({ kind: 'detail', value }) },
    ),
    activity: plainSection<ChangeRequestActivity>(
      core,
      'activity',
      'read a change request conversation',
      'activity',
      (driver, target) => driver.activity?.(target),
    ),
    // The checks are heard too: the Linked change request follower writes their counts.
    checks: plainSection<ChangeRequestChecks>(
      core,
      'checks',
      'read checks',
      'checks',
      (driver, target) => driver.checks?.(target),
      {
        observe: (value, target) => ({
          kind: 'checks',
          request: { repository: target.repository, number: target.number },
          value,
        }),
      },
    ),
    diffFiles: requestSection<ChangeRequestDiffFiles, string | null>(core, {
      section: 'diff-files',
      operation: 'read changed files',
      flag: 'diff',
      keyOf: (cursor) => [cursor],
      call: (driver, target, cursor) => driver.diffFiles?.(target, cursor),
    }),
    ...diffAtCommitReads(core),
    image: readImage(core),
    commits: requestSection<ChangeRequestCommits, string | null>(core, {
      section: 'commits',
      operation: 'read commits',
      flag: 'commits',
      keyOf: (cursor) => [cursor],
      call: (driver, target, cursor) => driver.commits?.(target, cursor),
    }),
    filePatch: requestSection<ChangeRequestFilePatch, ChangeRequestFileInput>(core, {
      section: 'file-patch',
      operation: 'read a file diff',
      flag: 'diff',
      keyOf: fileKey,
      call: (driver, target, file) => driver.filePatch?.(target, file),
    }),
    fileContents: requestSection<ChangeRequestFileContents, ChangeRequestFileInput>(core, {
      section: 'file-contents',
      operation: 'read file contents',
      flag: 'fileContents',
      keyOf: fileKey,
      call: (driver, target, file) => driver.fileContents?.(target, file),
    }),
    viewedFiles: plainSection<ChangeRequestViewedFiles>(
      core,
      'viewed-files',
      'read viewed files',
      'viewedFilesOnHost',
      (driver, target) => driver.viewedFiles?.(target),
    ),
    /** Read with `fresh` before a write: what the account may do can change at any time. */
    permissions: plainSection<ChangeRequestViewerPermissions>(
      core,
      'permissions',
      'read your permissions',
      'viewerPermissions',
      (driver, target) => driver.permissions?.(target),
    ),
    reviewerCandidates: requestSection<ChangeRequestReviewerCandidates, string | null>(core, {
      section: 'reviewer-candidates',
      operation: 'list reviewers',
      flag: 'reviewers',
      keyOf: (query) => [query],
      call: (driver, target, query) => driver.reviewerCandidates?.(target, query),
    }),
    labelCandidates: plainSection<ChangeRequestLabelCandidates>(
      core,
      'label-candidates',
      'list labels',
      'labels',
      (driver, target) => driver.labelCandidates?.(target),
    ),
    /** Not cached: a running check's log grows with every read. */
    checkLogs: (target: ChangeRequestTarget, input: ChangeRequestCheckLogInput) => {
      const prepared = core.prepareRequest(target, 'read check logs', 'checkLogs')
      if (!isPrepared(prepared)) {
        return Promise.resolve<ChangeRequestOutcome<readonly ChangeRequestCheckLog[]>>(prepared)
      }
      return core.invoke(prepared, target.repository.host, 'read check logs', (driver) =>
        driver.checkLogs?.(target, input),
      )
    },
  }
}
