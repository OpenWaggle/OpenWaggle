import { SOURCE_CONTROL_PROVIDER_NAMES } from '@shared/types/change-request'
import type {
  ChangeRequestCapabilities,
  ChangeRequestFailure,
  ChangeRequestOutcome,
} from '@shared/types/change-request-driver'
import type { ChangeRequestDriver } from '../../ports/change-request-driver'

/*
 * A provider's driver registered before its code loads (ADR 0109). The service knows the driver by
 * its id and declared capabilities, which live in a small module of the driver's folder; the first
 * method call loads the driver's own lazy module and every call after it goes to the driver. A load
 * that fails answers each call that waited for it and is tried again on the next call.
 */

type ProviderId = keyof typeof SOURCE_CONTROL_PROVIDER_NAMES

/** What the service needs of a driver before it loads. */
export interface LazyDriverDeclaration {
  readonly id: ProviderId
  readonly capabilities: ChangeRequestCapabilities
}

function unavailable(id: ProviderId) {
  const failure: ChangeRequestFailure = {
    ok: false,
    code: 'unknown',
    message: `OpenWaggle could not load its ${SOURCE_CONTROL_PROVIDER_NAMES[id]} support. Reinstall OpenWaggle if this keeps happening.`,
  }
  return failure
}

function missing(id: ProviderId, method: string) {
  const failure: ChangeRequestFailure = {
    ok: false,
    code: 'unsupported',
    message: `OpenWaggle's ${SOURCE_CONTROL_PROVIDER_NAMES[id]} support has no ${method}.`,
  }
  return failure
}

export function lazyChangeRequestDriver(
  declaration: LazyDriverDeclaration,
  load: () => Promise<ChangeRequestDriver>,
) {
  let loading: Promise<ChangeRequestDriver> | null = null
  const { id } = declaration

  function driver() {
    loading ??= load().catch((error: unknown) => {
      loading = null
      throw error
    })
    return loading
  }

  /** One call of `method`: the loaded driver's answer, or why there is none. */
  async function call<T>(
    method: string,
    run: (loaded: ChangeRequestDriver) => Promise<ChangeRequestOutcome<T>> | undefined,
  ) {
    let loaded: ChangeRequestDriver
    try {
      loaded = await driver()
    } catch {
      return unavailable(id)
    }
    return (await run(loaded)) ?? missing(id, method)
  }

  /**
   * Follows the request's events once the driver has loaded; stopping first follows nothing. A
   * driver that throws as it subscribes follows nothing either, as the service's own call does,
   * and a driver whose stop throws has stopped: the caller is never thrown at.
   */
  function subscribeEvents(
    ...args: Parameters<NonNullable<ChangeRequestDriver['subscribeEvents']>>
  ) {
    let stop: (() => void) | null = null
    let stopped = false
    driver().then(
      (loaded) => {
        if (stopped) return
        try {
          stop = loaded.subscribeEvents?.(...args) ?? null
        } catch {
          stop = null
        }
      },
      () => undefined,
    )
    return () => {
      stopped = true
      try {
        stop?.()
      } catch {
        // The driver's stream is gone either way, and the caller is leaving.
      }
    }
  }

  const proxy: ChangeRequestDriver = {
    id,
    capabilities: declaration.capabilities,
    viewer: (...args) => call('viewer', (d) => d.viewer(...args)),
    list: (...args) => call('list', (d) => d.list(...args)),
    summary: (...args) => call('summary', (d) => d.summary(...args)),
    detail: (...args) => call('detail', (d) => d.detail(...args)),
    listInvolvingViewer: (...args) =>
      call('host-wide list', (d) => d.listInvolvingViewer?.(...args)),
    listRepositories: (...args) => call('repository listing', (d) => d.listRepositories?.(...args)),
    activity: (...args) => call('activity', (d) => d.activity?.(...args)),
    checks: (...args) => call('checks', (d) => d.checks?.(...args)),
    checkLogs: (...args) => call('check logs', (d) => d.checkLogs?.(...args)),
    rerunChecks: (...args) => call('check re-run', (d) => d.rerunChecks?.(...args)),
    approveWorkflowRuns: (...args) =>
      call('workflow approval', (d) => d.approveWorkflowRuns?.(...args)),
    diffFiles: (...args) => call('diff', (d) => d.diffFiles?.(...args)),
    diffFilesAtCommit: (...args) => call('diff at a commit', (d) => d.diffFilesAtCommit?.(...args)),
    filePatchAtCommit: (...args) =>
      call('patch at a commit', (d) => d.filePatchAtCommit?.(...args)),
    image: (...args) => call('image read', (d) => d.image?.(...args)),
    commits: (...args) => call('commits', (d) => d.commits?.(...args)),
    filePatch: (...args) => call('patch', (d) => d.filePatch?.(...args)),
    fileContents: (...args) => call('file contents', (d) => d.fileContents?.(...args)),
    viewedFiles: (...args) => call('viewed files', (d) => d.viewedFiles?.(...args)),
    setViewedFiles: (...args) => call('viewed files', (d) => d.setViewedFiles?.(...args)),
    permissions: (...args) => call('permissions', (d) => d.permissions?.(...args)),
    runAction: (...args) => call('actions', (d) => d.runAction?.(...args)),
    update: (...args) => call('edit', (d) => d.update?.(...args)),
    comment: (...args) => call('comments', (d) => d.comment?.(...args)),
    updateComment: (...args) => call('comment edits', (d) => d.updateComment?.(...args)),
    replyToThread: (...args) => call('thread replies', (d) => d.replyToThread?.(...args)),
    setThreadResolved: (...args) => call('resolved threads', (d) => d.setThreadResolved?.(...args)),
    setReaction: (...args) => call('reactions', (d) => d.setReaction?.(...args)),
    submitReview: (...args) => call('reviews', (d) => d.submitReview?.(...args)),
    reviewerCandidates: (...args) => call('reviewers', (d) => d.reviewerCandidates?.(...args)),
    setReviewers: (...args) => call('reviewers', (d) => d.setReviewers?.(...args)),
    labelCandidates: (...args) => call('labels', (d) => d.labelCandidates?.(...args)),
    setLabels: (...args) => call('labels', (d) => d.setLabels?.(...args)),
    create: (...args) => call('creation', (d) => d.create?.(...args)),
    checkout: (...args) => call('checkout', (d) => d.checkout?.(...args)),
    defaultBranch: (...args) => call('default branch', (d) => d.defaultBranch?.(...args)),
    findForBranch: (...args) => call('branch lookup', (d) => d.findForBranch?.(...args)),
    forkParent: (...args) => call('fork lookup', (d) => d.forkParent?.(...args)),
    findForForkHead: (...args) => call('fork lookup', (d) => d.findForForkHead?.(...args)),
    subscribeEvents,
    listRepositoryOwners: (...args) =>
      call('repository owners', (d) => d.listRepositoryOwners?.(...args)),
    createRepository: (...args) =>
      call('repository creation', (d) => d.createRepository?.(...args)),
  }
  return proxy
}
