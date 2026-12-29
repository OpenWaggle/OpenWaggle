import type {
  SourceControlProviderId,
  SourceControlRepositoryIdentity,
} from '@shared/types/change-request'
import type { ChangeRequestSummary } from '@shared/types/change-request-hosted'
import { foldsNameCase } from '@shared/utils/change-request-url'
import type { ChangeRequestListSnapshotStore } from './change-request-list-snapshot-store'
import type { ChangeRequestUrlReadBackend } from './change-request-url-target'

/*
 * What the main bundle hands the Pull requests page's reads in the pull request tools' module
 * (types only, so neither side bundles the other): the service and Settings the URL reads use,
 * the hosts OpenWaggle knows, and the repositories of the person's projects.
 */

/** A Source control host whose provider is decided. */
export interface ChangeRequestPageHost {
  readonly provider: SourceControlProviderId
  readonly host: string
}

/** One remote of a project of this Host and the repository it names. */
export interface ChangeRequestProjectRepository {
  readonly projectPath: string
  readonly repository: SourceControlRepositoryIdentity
  /** The Git remote's name (for example `origin` or `github`); absent means `origin`. */
  readonly remoteName?: string
}

/** A project matched to a repository, with the remote that matched it. */
export interface MatchedProjectRepository {
  readonly projectPath: string
  readonly remoteName: string
  readonly isOrigin: boolean
}

export interface ChangeRequestPageBackend extends ChangeRequestUrlReadBackend {
  /** Every host with a decided provider and a credential in use; none when none is connected. */
  readonly hosts: () => Promise<readonly ChangeRequestPageHost[]>
  /** The person's projects' resolved remotes; read offline (`origin` first per project). */
  readonly projects: () => Promise<readonly ChangeRequestProjectRepository[]>
  /**
   * The project whose repository is `repository`, or null: prefers a project whose `origin`
   * matches, then the first matching project in the Sidebar's order.
   */
  readonly projectOf: (repository: SourceControlRepositoryIdentity) => Promise<string | null>
  /** Host-side last-known list snapshot and figure seed cache; absent in lightweight test fakes. */
  readonly listSnapshot?: ChangeRequestListSnapshotStore
  /** Drops a cached project entry after cloning or adding a project so reads see it immediately. */
  readonly forgetProject?: (projectPath: string) => void
}

/** Two identities name the same repository; GitHub and TanStack Source names ignore case. */
export function sameRepository(
  a: SourceControlRepositoryIdentity,
  b: SourceControlRepositoryIdentity,
) {
  const fold = (value: string) => (foldsNameCase(a.provider) ? value.toLowerCase() : value)
  return (
    a.provider === b.provider &&
    a.host.toLowerCase() === b.host.toLowerCase() &&
    fold(a.owner) === fold(b.owner) &&
    fold(a.repository) === fold(b.repository)
  )
}

/** One host's rows before each is given the project here whose repository it is. */
export interface SummaryRows {
  readonly items: readonly ChangeRequestSummary[]
  readonly nextCursor: string | null
}

/** Whether a project-remote entry came from `origin` (the default when `remoteName` is absent). */
export function isOriginProjectRepository(project: ChangeRequestProjectRepository) {
  return (project.remoteName ?? 'origin') === 'origin'
}

/**
 * The project here that holds `repository`, with the remote that matched it, or null.
 * Prefers a project whose `origin` matches; otherwise the first matching project in list order.
 */
export function matchProjectRepository(
  projects: readonly ChangeRequestProjectRepository[],
  repository: SourceControlRepositoryIdentity,
) {
  let fallback: ChangeRequestProjectRepository | null = null
  for (const project of projects) {
    if (!sameRepository(project.repository, repository)) continue
    if (isOriginProjectRepository(project)) {
      const matched: MatchedProjectRepository = {
        projectPath: project.projectPath,
        remoteName: 'origin',
        isOrigin: true,
      }
      return matched
    }
    fallback ??= project
  }
  if (fallback === null) return null
  const matched: MatchedProjectRepository = {
    projectPath: fallback.projectPath,
    remoteName: fallback.remoteName ?? 'origin',
    isOrigin: false,
  }
  return matched
}

/** The project here whose repository `repository` is, or null. */
export function projectPathOf(
  projects: readonly ChangeRequestProjectRepository[],
  repository: SourceControlRepositoryIdentity,
) {
  return matchProjectRepository(projects, repository)?.projectPath ?? null
}
