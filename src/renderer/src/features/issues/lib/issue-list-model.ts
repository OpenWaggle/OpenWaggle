import type { ChangeRequestFailure } from '@shared/types/change-request-driver'
import type {
  IssueHostList,
  IssueListView,
  IssuePageList,
  IssuePageRow,
  IssueProjectRepository,
} from '@shared/types/issue-page'
import type { IssueListState, IssueTrackerId } from '@shared/types/issue-tracker'

export const ISSUE_VIEW_TABS: readonly IssueListView[] = ['assigned', 'authored', 'involved', 'all']

export const ISSUE_VIEW_LABELS: Readonly<Record<IssueListView, string>> = {
  assigned: 'Assigned',
  authored: 'Created',
  involved: 'Involved',
  all: 'All',
}

export const ISSUE_STATE_OPTIONS: readonly {
  readonly value: IssueListState
  readonly label: string
}[] = [
  { value: 'open', label: 'Open' },
  { value: 'closed', label: 'Closed' },
  { value: 'all', label: 'All' },
]

export interface IssueHostFailure {
  readonly tracker: IssueTrackerId
  readonly host: string
  readonly failure: ChangeRequestFailure
}

export interface IssueHostMore {
  readonly tracker: IssueTrackerId
  readonly host: string
  readonly cursor: string
}

export interface IssueLoadedSuggestions {
  readonly repositories: readonly string[]
  readonly labels: readonly string[]
  readonly authors: readonly string[]
  readonly assignees: readonly string[]
  readonly hosts: readonly string[]
}

export type IssueListContent =
  | { readonly kind: 'loading' }
  | { readonly kind: 'error'; readonly error: unknown }
  | { readonly kind: 'no-host' }
  | {
      readonly kind: 'empty'
      readonly failures: readonly IssueHostFailure[]
    }
  | {
      readonly kind: 'rows'
      readonly rows: readonly IssuePageRow[]
      readonly failures: readonly IssueHostFailure[]
      readonly more: readonly IssueHostMore[]
    }

function compareUpdatedDesc(left: IssuePageRow, right: IssuePageRow) {
  const leftTime = Date.parse(left.updatedAt)
  const rightTime = Date.parse(right.updatedAt)
  if (Number.isFinite(leftTime) && Number.isFinite(rightTime) && rightTime !== leftTime) {
    return rightTime - leftTime
  }
  return right.number - left.number
}

function collectHostParts(hosts: readonly IssueHostList[]) {
  const seenUrls = new Set<string>()
  const rows: IssuePageRow[] = []
  const failures: IssueHostFailure[] = []
  const more: IssueHostMore[] = []
  for (const part of hosts) {
    if (!part.outcome.ok) {
      failures.push({ tracker: part.tracker, host: part.host, failure: part.outcome })
      continue
    }
    for (const item of part.outcome.value.items) {
      if (seenUrls.has(item.url)) continue
      seenUrls.add(item.url)
      rows.push(item)
    }
    if (part.outcome.value.nextCursor !== null) {
      more.push({ tracker: part.tracker, host: part.host, cursor: part.outcome.value.nextCursor })
    }
  }
  rows.sort(compareUpdatedDesc)
  return { rows, failures, more }
}

export function collectIssueListContent(input: {
  readonly result: IssuePageList | null
  readonly loading: boolean
  readonly error: unknown
}) {
  if (input.result === null) {
    if (input.error !== null && input.error !== undefined) {
      const err: IssueListContent = { kind: 'error', error: input.error }
      return err
    }
    const loading: IssueListContent = { kind: 'loading' }
    return loading
  }
  if (input.result.hosts.length === 0) {
    const noHost: IssueListContent = { kind: 'no-host' }
    return noHost
  }
  const { rows, failures, more } = collectHostParts(input.result.hosts)
  if (rows.length === 0 && more.length === 0) {
    const empty: IssueListContent = { kind: 'empty', failures }
    return empty
  }
  const loaded: IssueListContent = { kind: 'rows', rows, failures, more }
  return loaded
}

export function availableIssueStates(hosts: readonly IssueHostList[]) {
  const allStates: readonly IssueListState[] = ['open', 'closed', 'all']
  if (hosts.length === 0) return allStates
  const supported = new Set<IssueListState>()
  for (const part of hosts) {
    if (part.capabilities === null) return allStates
    for (const state of part.capabilities.listStates) supported.add(state)
  }
  if (supported.size === 0) return allStates
  return ISSUE_STATE_OPTIONS.map((option) => option.value).filter((state) => supported.has(state))
}

export function canCreateAnyIssue(result: IssuePageList | null) {
  if (result === null) return false
  if (result.projects.some((project) => project.canCreate)) return true
  return result.hosts.some((part) => part.capabilities?.create === true)
}

export function collectSuggestions(result: IssuePageList | null) {
  const repositories = new Set<string>()
  const labels = new Set<string>()
  const authors = new Set<string>()
  const assignees = new Set<string>()
  const hosts = new Set<string>()

  if (result !== null) {
    for (const project of result.projects) {
      repositories.add(project.repository)
      hosts.add(project.host)
    }
    for (const part of result.hosts) {
      hosts.add(part.host)
      if (!part.outcome.ok) continue
      for (const row of part.outcome.value.items) {
        repositories.add(row.repository)
        if (row.author !== null) authors.add(row.author.login)
        for (const label of row.labels) labels.add(label.name)
        for (const assignee of row.assignees) assignees.add(assignee.login)
      }
    }
  }
  const suggestions: IssueLoadedSuggestions = {
    repositories: [...repositories].sort(),
    labels: [...labels].sort(),
    authors: [...authors].sort(),
    assignees: [...assignees].sort(),
    hosts: [...hosts].sort(),
  }
  return suggestions
}

export function creatableProjects(result: IssuePageList | null) {
  const empty: readonly IssueProjectRepository[] = []
  if (result === null) return empty
  const seen = new Set<string>()
  const unique: IssueProjectRepository[] = []
  for (const project of result.projects) {
    if (!project.canCreate) continue
    const key = `${project.tracker}:${project.host}:${project.repository}`
    if (seen.has(key)) continue
    seen.add(key)
    unique.push(project)
  }
  return unique
}
