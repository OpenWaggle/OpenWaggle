import type {
  SourceControlProviderId,
  SourceControlRepositoryIdentity,
} from '@shared/types/change-request'
import type { ChangeRequestSummary } from '@shared/types/change-request-hosted'
import { foldsNameCase } from '@shared/utils/change-request-url'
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

/** A project of this Host and the repository its primary remote names. */
export interface ChangeRequestProjectRepository {
  readonly projectPath: string
  readonly repository: SourceControlRepositoryIdentity
}

export interface ChangeRequestPageBackend extends ChangeRequestUrlReadBackend {
  /** Every host with a decided provider and a credential in use; none when none is connected. */
  readonly hosts: () => Promise<readonly ChangeRequestPageHost[]>
  /** The person's projects whose primary remote names a repository; read offline. */
  readonly projects: () => Promise<readonly ChangeRequestProjectRepository[]>
  /** The first project whose repository is `repository`, or null; stops once one matches. */
  readonly projectOf: (repository: SourceControlRepositoryIdentity) => Promise<string | null>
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

/** The project here whose repository `repository` is, or null. */
export function projectPathOf(
  projects: readonly ChangeRequestProjectRepository[],
  repository: SourceControlRepositoryIdentity,
) {
  return (
    projects.find((project) => sameRepository(project.repository, repository))?.projectPath ?? null
  )
}
