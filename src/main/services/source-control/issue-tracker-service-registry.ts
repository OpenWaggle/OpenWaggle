import { SOURCE_CONTROL_PROVIDER_NAMES } from '@shared/types/change-request'
import type { IssueCapabilities, IssueFailure, IssueTrackerId } from '@shared/types/issue-tracker'
import type { IssueTrackerDriver } from '../../ports/issue-tracker-driver'

export type IssueCapabilityFlag = {
  [K in keyof IssueCapabilities]: IssueCapabilities[K] extends boolean ? K : never
}[keyof IssueCapabilities]

type OptionalMethod = Exclude<keyof IssueTrackerDriver, 'id' | 'capabilities' | 'list' | 'detail'>

const FLAG_METHODS: readonly (readonly [IssueCapabilityFlag, readonly OptionalMethod[]])[] = [
  ['hostWideList', ['listInvolvingViewer']],
  ['comments', ['comments', 'comment']],
  ['create', ['create']],
  ['edit', ['update']],
  ['editComment', ['updateComment']],
  ['editState', ['setState']],
  ['stateReasons', ['setState']],
  ['labels', ['setLabels', 'labelCandidates']],
  ['assignees', ['setAssignees', 'assigneeCandidates']],
  ['templates', ['templates']],
  ['reactions', ['setReaction']],
  ['images', ['image']],
  ['viewerPermissions', ['permissions']],
]

export function effectiveIssueCapabilities(driver: IssueTrackerDriver) {
  const declared = driver.capabilities
  const effective: {
    -readonly [K in keyof IssueCapabilities]: IssueCapabilities[K]
  } = { ...declared }
  for (const [flag, methods] of FLAG_METHODS) {
    effective[flag] = declared[flag] && methods.every((method) => driver[method] !== undefined)
  }
  effective.hostListFilters = effective.hostWideList ? declared.hostListFilters : []
  effective.stateReasons = effective.stateReasons && effective.editState
  const value: IssueCapabilities = effective
  return value
}

export interface RegisteredIssueTrackerDriver {
  readonly driver: IssueTrackerDriver
  readonly capabilities: IssueCapabilities
}

export function noIssueDriverFailure(tracker: IssueTrackerId, host: string) {
  const known: Readonly<Record<string, string>> = SOURCE_CONTROL_PROVIDER_NAMES
  const name = known[tracker] ?? tracker
  const failure: IssueFailure = {
    ok: false,
    code: 'unsupported',
    message: `OpenWaggle cannot read ${name} issues on ${host} yet.`,
  }
  return failure
}

export function unsupportedIssueFailure(host: string, operation: string) {
  const failure: IssueFailure = {
    ok: false,
    code: 'unsupported',
    message: `OpenWaggle cannot ${operation} on ${host}.`,
  }
  return failure
}

export function invalidIssueTargetFailure(message: string) {
  const failure: IssueFailure = { ok: false, code: 'invalid-target', message }
  return failure
}

export function createIssueTrackerRegistry(initial: readonly IssueTrackerDriver[] = []) {
  const registered = new Map<IssueTrackerId, RegisteredIssueTrackerDriver>()
  for (const driver of initial) {
    registered.set(driver.id, { driver, capabilities: effectiveIssueCapabilities(driver) })
  }
  return {
    register: (driver: IssueTrackerDriver) => {
      registered.set(driver.id, { driver, capabilities: effectiveIssueCapabilities(driver) })
    },
    unregister: (id: IssueTrackerId) => registered.delete(id),
    get: (id: IssueTrackerId) => registered.get(id) ?? null,
    list: () => [...registered.values()],
    ids: () => [...registered.keys()],
  }
}

export type IssueTrackerRegistry = ReturnType<typeof createIssueTrackerRegistry>
