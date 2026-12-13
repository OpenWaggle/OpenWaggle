import type {
  ExtensionInvokeResult,
  JsonValue,
  OpenWaggleExtensionMountContext,
} from '@openwaggle/extension-sdk'

export const STORAGE_CONFIG = 'config'
export const STORAGE_STATE = 'state'
export const CONFIG_KEY = 'github.issues.config'
export const SUMMARY_KEY = 'openwaggle.github.issues.summary'

type StorageKind = typeof STORAGE_CONFIG | typeof STORAGE_STATE

/** The repository and labels the extension's surfaces and Pi tool read. */
export type GithubIssuesConfig = {
  readonly owner: string
  readonly repo: string
  readonly labels: string[]
}

export type IssueSummaryItem = {
  readonly number: number
  readonly title: string
  readonly url: string
  readonly updatedAt: string
  readonly labels: string[]
}

/** The issue counts and recent rows every surface reads from package state. */
export type IssueSummary = {
  readonly repository: string
  readonly open: number
  readonly stale: number
  readonly ready: number
  readonly labels: string[]
  readonly issues: IssueSummaryItem[]
  readonly updatedAt: string
}

/** An object from GitHub or package storage, with the fields the fixture reads still unchecked. */
type Fields<TKey extends string> = { readonly [Key in TKey]?: unknown }

type IssueField = 'number' | 'title' | 'html_url' | 'updated_at' | 'labels' | 'pull_request'
type ConfigField = 'owner' | 'repo' | 'labels'
type SummaryItemField = 'number' | 'title' | 'url' | 'updatedAt' | 'labels'
type SummaryField = 'repository' | 'open' | 'stale' | 'ready' | 'labels' | 'issues' | 'updatedAt'

export const DEFAULT_CONFIG: GithubIssuesConfig = {
  owner: 'OpenWaggle',
  repo: 'OpenWaggle',
  labels: ['enhancement', 'ready-for-agent'],
}

const GITHUB_API_ORIGIN = 'https://api.github.com'
const GITHUB_API_VERSION = '2022-11-28'
const ISSUE_PAGE_SIZE = 100
const MAX_ISSUE_PAGES = 3
const STALE_ISSUE_AGE_DAYS = 30
const DAY_MS = 24 * 60 * 60 * 1000
const STALE_ISSUE_AGE_MS = STALE_ISSUE_AGE_DAYS * DAY_MS
const SUMMARY_ISSUE_LIMIT = 8
const READY_LABEL = 'ready-for-agent'

function isFields<TKey extends string>(value: unknown): value is Fields<TKey> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function objectValue<TKey extends string>(value: unknown) {
  return isFields<TKey>(value) ? value : null
}

function stringList(value: unknown) {
  return Array.isArray(value)
    ? value.filter((entry): entry is string => typeof entry === 'string')
    : null
}

function labelName(value: unknown) {
  if (typeof value === 'string') {
    return value
  }

  const object = objectValue<'name'>(value)
  return object && typeof object.name === 'string' ? object.name : null
}

function issueFromValue(value: unknown) {
  const object = objectValue<IssueField>(value)
  if (!object || object.pull_request || typeof object.updated_at !== 'string') {
    return null
  }

  const issue: IssueSummaryItem = {
    number: typeof object.number === 'number' ? object.number : 0,
    title: typeof object.title === 'string' ? object.title : 'Untitled issue',
    url: typeof object.html_url === 'string' ? object.html_url : '',
    updatedAt: object.updated_at,
    labels: Array.isArray(object.labels)
      ? object.labels.flatMap((label: unknown) => {
          const name = labelName(label)
          return name === null ? [] : [name]
        })
      : [],
  }
  return issue
}

function issuesUrl(config: GithubIssuesConfig, page: number) {
  const owner = encodeURIComponent(config.owner)
  const repo = encodeURIComponent(config.repo)
  const url = new URL(`/repos/${owner}/${repo}/issues`, GITHUB_API_ORIGIN)
  url.searchParams.set('state', 'open')
  url.searchParams.set('per_page', String(ISSUE_PAGE_SIZE))
  url.searchParams.set('page', String(page))
  return url
}

async function errorBody(response: Response) {
  try {
    return await response.text()
  } catch {
    return ''
  }
}

async function fetchIssuePage(config: GithubIssuesConfig, page: number) {
  const response = await fetch(issuesUrl(config, page), {
    headers: {
      Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': GITHUB_API_VERSION,
    },
  })

  if (!response.ok) {
    const body = await errorBody(response)
    throw new Error(`GitHub issues request failed with ${String(response.status)}: ${body}`)
  }

  const payload: unknown = await response.json()
  if (!Array.isArray(payload)) {
    throw new Error('GitHub issues response must be an array.')
  }

  return {
    rawCount: payload.length,
    issues: payload.flatMap((value: unknown) => {
      const issue = issueFromValue(value)
      return issue === null ? [] : [issue]
    }),
  }
}

async function fetchOpenIssues(config: GithubIssuesConfig) {
  const issues: IssueSummaryItem[] = []
  for (let page = 1; page <= MAX_ISSUE_PAGES; page += 1) {
    const pageResult = await fetchIssuePage(config, page)
    issues.push(...pageResult.issues)
    if (pageResult.rawCount < ISSUE_PAGE_SIZE) {
      break
    }
  }
  return issues
}

export function normalizeLabels(value: string) {
  return value.split(',').flatMap((label) => {
    const trimmedLabel = label.trim()
    return trimmedLabel.length > 0 ? [trimmedLabel] : []
  })
}

function trimmedOr(value: unknown, fallback: string) {
  return typeof value === 'string' && value.trim() ? value.trim() : fallback
}

export function normalizeConfig(value: unknown): GithubIssuesConfig {
  const object = objectValue<ConfigField>(value)
  if (!object) {
    return DEFAULT_CONFIG
  }

  const owner = trimmedOr(object.owner, 'OpenWaggle')
  const repo = trimmedOr(object.repo, 'OpenWaggle')
  const labels = Array.isArray(object.labels)
    ? object.labels.flatMap((label: unknown) => {
        if (typeof label !== 'string') {
          return []
        }
        const trimmedLabel = label.trim()
        return trimmedLabel ? [trimmedLabel] : []
      })
    : DEFAULT_CONFIG.labels

  return { owner, repo, labels: labels.length > 0 ? labels : DEFAULT_CONFIG.labels }
}

function normalizeIssueSummaryItem(value: unknown) {
  const object = objectValue<SummaryItemField>(value)
  if (!object) {
    return null
  }

  const issue: IssueSummaryItem = {
    number: typeof object.number === 'number' ? object.number : 0,
    title: typeof object.title === 'string' ? object.title : 'Untitled issue',
    url: typeof object.url === 'string' ? object.url : '',
    updatedAt: typeof object.updatedAt === 'string' ? object.updatedAt : 'Unknown update time',
    labels: stringList(object.labels) ?? [],
  }
  return issue
}

export function normalizeSummary(value: unknown) {
  const object = objectValue<SummaryField>(value)
  if (!object) {
    return null
  }

  const summary: IssueSummary = {
    repository:
      typeof object.repository === 'string'
        ? object.repository
        : `${DEFAULT_CONFIG.owner}/${DEFAULT_CONFIG.repo}`,
    open: typeof object.open === 'number' ? object.open : 0,
    stale: typeof object.stale === 'number' ? object.stale : 0,
    ready: typeof object.ready === 'number' ? object.ready : 0,
    labels: stringList(object.labels) ?? DEFAULT_CONFIG.labels,
    issues: Array.isArray(object.issues)
      ? object.issues.flatMap((entry: unknown) => {
          const issue = normalizeIssueSummaryItem(entry)
          return issue === null ? [] : [issue]
        })
      : [],
    updatedAt: typeof object.updatedAt === 'string' ? object.updatedAt : 'Not fetched yet',
  }
  return summary
}

export async function fetchIssueSummary(config: unknown) {
  const normalizedConfig = normalizeConfig(config)
  const issues = await fetchOpenIssues(normalizedConfig)
  const staleBefore = Date.now() - STALE_ISSUE_AGE_MS
  const stale = issues.filter((issue) => Date.parse(issue.updatedAt) < staleBefore).length
  const ready = issues.filter((issue) =>
    issue.labels.some((label) => label.toLowerCase() === READY_LABEL),
  ).length

  const summary: IssueSummary = {
    repository: `${normalizedConfig.owner}/${normalizedConfig.repo}`,
    open: issues.length,
    stale,
    ready,
    labels: normalizedConfig.labels,
    issues: issues.slice(0, SUMMARY_ISSUE_LIMIT).map((issue) => ({
      number: issue.number,
      title: issue.title,
      url: issue.url,
      updatedAt: issue.updatedAt,
      labels: issue.labels,
    })),
    updatedAt: `Updated from GitHub at ${new Date().toISOString()}`,
  }
  return summary
}

function firstProjectPath(context: OpenWaggleExtensionMountContext) {
  return context.projectPaths[0] ?? null
}

function projectScope(context: OpenWaggleExtensionMountContext) {
  const projectPath = firstProjectPath(context)
  if (!projectPath) {
    throw new Error('GitHub Issues Overview fixture requires a project-scoped mount.')
  }
  return { kind: 'project', projectPath } as const
}

function packageStorage(context: OpenWaggleExtensionMountContext, storageKind: StorageKind) {
  return storageKind === STORAGE_CONFIG
    ? context.sdk.storage.packageConfig
    : context.sdk.storage.packageState
}

function storedResultValue<TValue>(result: ExtensionInvokeResult<TValue>) {
  if (!result.ok) {
    throw new Error(result.error.message)
  }

  return result.value
}

export async function getStoredValue(
  context: OpenWaggleExtensionMountContext,
  storageKind: StorageKind,
  key: string,
) {
  const value = await packageStorage(context, storageKind).project.get(projectScope(context), key)
  return storedResultValue(value).value
}

export async function setStoredValue(
  context: OpenWaggleExtensionMountContext,
  storageKind: StorageKind,
  key: string,
  value: JsonValue,
) {
  const result = await packageStorage(context, storageKind).project.set(
    projectScope(context),
    key,
    value,
  )
  return storedResultValue(result)
}
