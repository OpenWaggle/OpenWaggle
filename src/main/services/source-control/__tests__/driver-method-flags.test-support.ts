import type { ChangeRequestDriver } from '../../../ports/change-request-driver'

/*
 * Each optional driver method and the capability flag that says it is on. A lazily loaded driver
 * is registered behind a proxy that has every method (change-request-lazy-driver.ts), so the
 * service cannot turn off a flag whose method is missing: each driver's own test checks its
 * declared flags against its methods both ways with this table. It is keyed by every optional
 * method of the port, so a method added to the port without a row here fails the typecheck.
 */

/** The port's optional members that are methods. */
type OptionalMethod = {
  [K in keyof ChangeRequestDriver]-?: object extends Pick<ChangeRequestDriver, K>
    ? NonNullable<ChangeRequestDriver[K]> extends (...args: never[]) => unknown
      ? K
      : never
    : never
}[keyof ChangeRequestDriver]

/** Each optional method, and whether the driver's capabilities say it is on. */
export const METHOD_FLAGS: Readonly<
  Record<OptionalMethod, (driver: ChangeRequestDriver) => boolean>
> = {
  listInvolvingViewer: (driver) => driver.capabilities.hostWideList,
  listRepositories: (driver) => driver.capabilities.hostRepositoryList,
  activity: (driver) => driver.capabilities.activity,
  checks: (driver) => driver.capabilities.checks,
  checkLogs: (driver) => driver.capabilities.checkLogs,
  rerunChecks: (driver) => driver.capabilities.rerunChecks,
  approveWorkflowRuns: (driver) => driver.capabilities.approveWorkflowRuns,
  diffFiles: (driver) => driver.capabilities.diff,
  filePatch: (driver) => driver.capabilities.diff,
  diffFilesAtCommit: (driver) => driver.capabilities.diffAtCommit,
  filePatchAtCommit: (driver) => driver.capabilities.diffAtCommit,
  image: (driver) => driver.capabilities.images,
  commits: (driver) => driver.capabilities.commits,
  fileContents: (driver) => driver.capabilities.fileContents,
  viewedFiles: (driver) => driver.capabilities.viewedFilesOnHost,
  setViewedFiles: (driver) => driver.capabilities.viewedFilesOnHost,
  permissions: (driver) => driver.capabilities.viewerPermissions,
  runAction: (driver) => driver.capabilities.actions.length > 0,
  update: (driver) => driver.capabilities.edit,
  comment: (driver) => driver.capabilities.comment,
  updateComment: (driver) => driver.capabilities.editComment,
  replyToThread: (driver) => driver.capabilities.threadReplies,
  setThreadResolved: (driver) => driver.capabilities.resolveThreads,
  setReaction: (driver) => driver.capabilities.reactions,
  submitReview: (driver) => driver.capabilities.reviewVerdicts.length > 0,
  reviewerCandidates: (driver) => driver.capabilities.reviewers,
  setReviewers: (driver) => driver.capabilities.reviewers,
  labelCandidates: (driver) => driver.capabilities.labels,
  setLabels: (driver) => driver.capabilities.labels,
  create: (driver) => driver.capabilities.create,
  checkout: (driver) => driver.capabilities.checkout,
  defaultBranch: (driver) => driver.capabilities.defaultBranch,
  findForBranch: (driver) => driver.capabilities.branchLookup,
  forkParent: (driver) => driver.capabilities.forkLookups,
  findForForkHead: (driver) => driver.capabilities.forkLookups,
  subscribeEvents: (driver) => driver.capabilities.liveEvents,
  listRepositoryOwners: (driver) => driver.capabilities.createRepository,
  createRepository: (driver) => driver.capabilities.createRepository,
}

function isOptionalMethod(key: string): key is OptionalMethod {
  return Object.hasOwn(METHOD_FLAGS, key)
}

/** The methods a driver has whose flag it declares off: each should be on, or the method gone. */
export function methodsDeclaredOff(driver: ChangeRequestDriver) {
  return Object.keys(METHOD_FLAGS)
    .filter(isOptionalMethod)
    .filter((method) => driver[method] !== undefined && !METHOD_FLAGS[method](driver))
}
