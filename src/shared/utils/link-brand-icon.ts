/**
 * Resolves known developer-tool and source-control brand icons from a link's URL, hostname, path
 * shape, and OpenWaggle's configured source-control host providers so self-hosted and SSO-gated
 * instances (such as corporate GitLab or Jira) show recognizable icons without external requests.
 */
import type { SourceControlProviderId } from '@shared/types/change-request'
import type { SourceControlHostChoice } from '@shared/types/source-control'
import { normalizeHostname } from './favicon'

export type WebsiteBrandIconKind =
  | 'github'
  | 'gitlab'
  | 'tanstack-source'
  | 'bitbucket'
  | 'jira'
  | 'confluence'
  | 'linear'
  | 'notion'
  | 'figma'
  | 'slack'

export interface SourceControlHostProviderLookup {
  readonly sourceControlHostProviders?: Readonly<Record<string, SourceControlHostChoice>>
  readonly sourceControlDetectedHostProviders?: Readonly<Record<string, SourceControlProviderId>>
  readonly sourceControlProjectDeclarations?: Readonly<
    Record<
      string,
      {
        readonly approved?: Readonly<Record<string, SourceControlProviderId>>
      }
    >
  >
}

const EXACT_BRAND_HOSTS: Readonly<Record<string, WebsiteBrandIconKind>> = {
  'github.com': 'github',
  'gitlab.com': 'gitlab',
  'source.tanstack.com': 'tanstack-source',
  'bitbucket.org': 'bitbucket',
  'linear.app': 'linear',
  'notion.so': 'notion',
  'www.notion.so': 'notion',
  'figma.com': 'figma',
  'www.figma.com': 'figma',
  'slack.com': 'slack',
}

const PREFIX_BRAND_HOSTS: readonly (readonly [string, WebsiteBrandIconKind])[] = [
  ['gitlab.', 'gitlab'],
  ['bitbucket.', 'bitbucket'],
  ['jira.', 'jira'],
  ['confluence.', 'confluence'],
]

const SUFFIX_BRAND_HOSTS: readonly (readonly [string, WebsiteBrandIconKind])[] = [
  ['.ghe.com', 'github'],
  ['.linear.app', 'linear'],
  ['.notion.site', 'notion'],
  ['.slack.com', 'slack'],
]

const GITLAB_PATH_PATTERN =
  /^\/.+\/-\/(?:merge_requests|issues|pipelines|jobs|milestones|epics|snippets)\/\d+(?:\/|$)/u

const JIRA_BROWSE_ISSUE_PATH_PATTERN = /^\/(?:jira\/)?browse\/[A-Z][A-Z0-9_]{1,15}-\d+(?:\/|$)/u
const JIRA_EXPLICIT_BROWSE_PATH_PATTERN = /^\/jira\/browse\/[A-Z][A-Z0-9_]{1,15}-\d+(?:\/|$)/u
const JIRA_TRACKER_HOST_PREFIXES = ['jira.', 'issues.', 'tracker.', 'tickets.', 'bugs.'] as const
const JIRA_CLOUD_PATH_PATTERN = /^\/(?:browse|jira|issues|projects|servicedesk)(?:\/|$)/u
const CONFLUENCE_WIKI_PATH_PATTERN = /^\/wiki(?:\/|$)/u
const CONFLUENCE_SELF_HOSTED_PATH_PATTERN =
  /^\/(?:wiki\/spaces\/[^/]+|display\/[^/]+|pages\/viewpage\.action)(?:\/|$)/u

function hostLookupKeys(rawHost: string) {
  const normalized = normalizeHostname(rawHost)
  if (!normalized) return []
  const keys = [normalized]
  const colonIndex = normalized.lastIndexOf(':')
  if (colonIndex > 0 && !normalized.includes(']')) {
    const bareHost = normalized.slice(0, colonIndex)
    if (bareHost) keys.push(bareHost)
  }
  return keys
}

function lookupApprovedDeclarationProvider(
  keys: readonly string[],
  declarations: SourceControlHostProviderLookup['sourceControlProjectDeclarations'],
) {
  if (!declarations) return null
  for (const declaration of Object.values(declarations)) {
    const approved = declaration.approved
    if (!approved) continue
    for (const key of keys) {
      const provider = approved[key]
      if (provider) return provider
    }
  }
  return null
}

/**
 * Resolves the configured or detected OpenWaggle source-control provider for `hostKey`
 * (`host` or `host:port`), honoring an explicit `unsupported` user override.
 */
export function resolveConfiguredSourceControlProvider(
  hostKey: string,
  settings: SourceControlHostProviderLookup | null | undefined,
) {
  if (!settings) return null
  const keys = hostLookupKeys(hostKey)
  if (keys.length === 0) return null

  for (const key of keys) {
    const userChoice = settings.sourceControlHostProviders?.[key]
    if (userChoice === 'unsupported') return null
    if (userChoice) return userChoice
  }

  for (const key of keys) {
    const detected = settings.sourceControlDetectedHostProviders?.[key]
    if (detected) return detected
  }

  return lookupApprovedDeclarationProvider(keys, settings.sourceControlProjectDeclarations)
}

function resolveBrandFromHost(host: string) {
  const exact = EXACT_BRAND_HOSTS[host]
  if (exact) return exact
  for (const [prefix, kind] of PREFIX_BRAND_HOSTS) {
    if (host.startsWith(prefix)) return kind
  }
  for (const [suffix, kind] of SUFFIX_BRAND_HOSTS) {
    if (host.endsWith(suffix)) return kind
  }
  return null
}

function resolveBrandFromAtlassianHost(host: string, pathname: string) {
  if (!host.endsWith('.atlassian.net')) return null
  if (CONFLUENCE_WIKI_PATH_PATTERN.test(pathname)) return 'confluence' as const
  if (JIRA_CLOUD_PATH_PATTERN.test(pathname)) return 'jira' as const
  return null
}

function resolveBrandFromPath(host: string, pathname: string) {
  if (GITLAB_PATH_PATTERN.test(pathname)) return 'gitlab' as const
  if (JIRA_EXPLICIT_BROWSE_PATH_PATTERN.test(pathname)) return 'jira' as const
  if (
    JIRA_TRACKER_HOST_PREFIXES.some((prefix) => host.startsWith(prefix)) &&
    JIRA_BROWSE_ISSUE_PATH_PATTERN.test(pathname)
  ) {
    return 'jira' as const
  }
  if (host.startsWith('wiki.') && CONFLUENCE_SELF_HOSTED_PATH_PATTERN.test(pathname)) {
    return 'confluence' as const
  }
  return null
}

/**
 * Resolves a built-in brand icon for an external HTTP/HTTPS link using:
 * 1. OpenWaggle's configured/detected source-control provider for that host,
 * 2. Known public & self-hosted hostnames,
 * 3. Unmistakable product URL shapes (GitLab `/-/...`, Jira `/browse/KEY-123`, Atlassian Cloud).
 */
export function resolveWebsiteBrandIcon(
  href: string | null | undefined,
  configuredProvider?: SourceControlProviderId | null,
) {
  if (configuredProvider) return configuredProvider
  if (!href) return null
  let parsed: URL
  try {
    parsed = new URL(href.startsWith('//') ? `https:${href}` : href)
  } catch {
    return null
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null
  const host = normalizeHostname(parsed.hostname)
  if (!host) return null

  return (
    resolveBrandFromHost(host) ??
    resolveBrandFromAtlassianHost(host, parsed.pathname) ??
    resolveBrandFromPath(host, parsed.pathname)
  )
}
