import type {
  ChangeRequestCapabilities,
  ChangeRequestFailure,
} from '@shared/types/change-request-driver'
import { SOURCE_CONTROL_PROVIDER_NAMES } from '@shared/types/change-request'
import type { ChangeRequestDriver } from '../../ports/change-request-driver'

/*
 * The drivers the change-request service knows, by provider id. A driver registered as it is has
 * its declared capabilities trusted only as far as its methods go: a flag whose method is missing
 * is turned off here, so the window never offers what the driver would refuse. A lazily loaded
 * driver (GitLab, TanStack Source) is registered behind a proxy that has every method
 * (change-request-lazy-driver.ts), so its declared flags stand: each driver's capability test and
 * the built modules' test keep them true to its methods (`capabilityGaps` empty both ways).
 */

export type ChangeRequestCapabilityFlag = {
  [K in keyof ChangeRequestCapabilities]: ChangeRequestCapabilities[K] extends boolean ? K : never
}[keyof ChangeRequestCapabilities]

type OptionalMethod = Exclude<
  keyof ChangeRequestDriver,
  'id' | 'capabilities' | 'viewer' | 'list' | 'summary' | 'detail'
>

const FLAG_METHODS: readonly (readonly [ChangeRequestCapabilityFlag, readonly OptionalMethod[]])[] =
  [
    ['hostWideList', ['listInvolvingViewer']],
    ['activity', ['activity']],
    ['checks', ['checks']],
    ['checkLogs', ['checkLogs']],
    ['rerunChecks', ['rerunChecks']],
    ['approveWorkflowRuns', ['approveWorkflowRuns']],
    ['diff', ['diffFiles', 'filePatch']],
    ['diffAtCommit', ['diffFilesAtCommit', 'filePatchAtCommit']],
    ['images', ['image']],
    ['commits', ['commits']],
    ['fileContents', ['fileContents']],
    ['viewedFilesOnHost', ['viewedFiles', 'setViewedFiles']],
    ['viewerPermissions', ['permissions']],
    ['edit', ['update']],
    ['comment', ['comment']],
    ['editComment', ['updateComment']],
    ['threadReplies', ['replyToThread']],
    ['resolveThreads', ['setThreadResolved']],
    ['reactions', ['setReaction']],
    ['lineComments', ['submitReview']],
    ['reviewers', ['reviewerCandidates', 'setReviewers']],
    ['labels', ['labelCandidates', 'setLabels']],
    ['create', ['create']],
    ['draftRequests', ['create']],
    ['checkout', ['checkout']],
    ['defaultBranch', ['defaultBranch']],
    ['branchLookup', ['findForBranch']],
    ['forkLookups', ['forkParent', 'findForForkHead']],
    ['liveEvents', ['subscribeEvents']],
    ['hostRepositoryList', ['listRepositories']],
    ['createRepository', ['listRepositoryOwners', 'createRepository']],
  ]

/** What a driver really offers: its declared flags, less those whose methods it lacks. */
export function effectiveCapabilities(driver: ChangeRequestDriver) {
  const declared = driver.capabilities
  const effective: {
    -readonly [K in keyof ChangeRequestCapabilities]: ChangeRequestCapabilities[K]
  } = { ...declared }
  for (const [flag, methods] of FLAG_METHODS) {
    effective[flag] = declared[flag] && methods.every((method) => driver[method] !== undefined)
  }
  effective.hostListFilters = effective.hostWideList
    ? declared.hostListFilters.filter((filter) => filter !== 'checks' || declared.listChecks)
    : []
  const acts = driver.runAction !== undefined
  effective.actions = acts ? declared.actions : []
  const merges = effective.actions.some(
    (action) => action === 'merge' || action === 'enable-auto-merge',
  )
  effective.mergeMethods = merges ? declared.mergeMethods : []
  effective.updateBranchMethods = effective.actions.includes('update-branch')
    ? declared.updateBranchMethods
    : []
  effective.reviewVerdicts = driver.submitReview ? declared.reviewVerdicts : []
  effective.lineComments = effective.lineComments && effective.reviewVerdicts.length > 0
  effective.draftRequests = effective.draftRequests && effective.create
  effective.editBase = effective.editBase && effective.edit
  const value: ChangeRequestCapabilities = effective
  return value
}

/** Flags a driver declares on that its methods cannot honour; empty for a consistent driver. */
export function capabilityGaps(driver: ChangeRequestDriver) {
  const effective = effectiveCapabilities(driver)
  const declared = driver.capabilities
  const gaps: string[] = []
  for (const [flag] of FLAG_METHODS) {
    if (declared[flag] && !effective[flag]) gaps.push(flag)
  }
  if (declared.actions.length > effective.actions.length) gaps.push('actions')
  if (declared.mergeMethods.length > effective.mergeMethods.length) gaps.push('mergeMethods')
  if (declared.updateBranchMethods.length > effective.updateBranchMethods.length) {
    gaps.push('updateBranchMethods')
  }
  if (declared.reviewVerdicts.length > effective.reviewVerdicts.length) gaps.push('reviewVerdicts')
  return gaps
}

export interface RegisteredChangeRequestDriver {
  readonly driver: ChangeRequestDriver
  readonly capabilities: ChangeRequestCapabilities
}

/** A provider OpenWaggle has no driver for yet, named with the host the request is on. */
export function noDriverFailure(provider: string, host: string) {
  const known: Readonly<Record<string, string>> = SOURCE_CONTROL_PROVIDER_NAMES
  const name = known[provider] ?? provider
  const failure: ChangeRequestFailure = {
    ok: false,
    code: 'unsupported',
    message: `OpenWaggle cannot read ${name} requests on ${host} yet.`,
  }
  return failure
}

export function unsupportedFailure(host: string, operation: string) {
  const failure: ChangeRequestFailure = {
    ok: false,
    code: 'unsupported',
    message: `OpenWaggle cannot ${operation} on ${host}.`,
  }
  return failure
}

export function invalidTargetFailure(message: string) {
  const failure: ChangeRequestFailure = { ok: false, code: 'invalid-target', message }
  return failure
}

/** Drivers by provider id. A later driver with the same id replaces the earlier one. */
export function createChangeRequestDriverRegistry(drivers: readonly ChangeRequestDriver[]) {
  const registered = new Map<string, RegisteredChangeRequestDriver>()
  for (const driver of drivers) {
    registered.set(driver.id, { driver, capabilities: effectiveCapabilities(driver) })
  }
  return {
    get: (provider: string) => registered.get(provider) ?? null,
    providers: () => [...registered.keys()],
  }
}

export type ChangeRequestDriverRegistry = ReturnType<typeof createChangeRequestDriverRegistry>
