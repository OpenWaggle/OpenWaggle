import type { SourceControlRepositoryIdentity } from '@shared/types/change-request'
import type {
  BackgroundCloneTarget,
  CloneHostRepositoryItem,
  CloneHostSummary,
  InspectCloneDestinationResult,
  InspectCloneUrlResult,
} from '@shared/types/repository-clone'

/*
 * What the Clone a repository dialog is about to clone, from either way in: a repository picked
 * from a connected host, or a pasted URL the Host inspected (#702 story 67).
 */

export type CloneRepositoryTab = 'host' | 'url'

/** The connected hosts the Host listed, once it has answered. */
export interface CloneHostsState {
  readonly loaded: boolean
  readonly hosts: readonly CloneHostSummary[]
  readonly error: string | null
}

export interface CloneSource {
  /** The provider repository to clone, for a host pick only (drives the folder inspection). */
  readonly identity: SourceControlRepositoryIdentity | null
  readonly target: BackgroundCloneTarget | null
  readonly label: string
  readonly defaultFolderName: string
  readonly existingProjectPath: string | null
}

function describeHostSource(selectedRepo: CloneHostRepositoryItem | null) {
  if (selectedRepo === null) {
    const none: CloneSource = {
      identity: null,
      target: null,
      label: '',
      defaultFolderName: '',
      existingProjectPath: null,
    }
    return none
  }
  const identity: SourceControlRepositoryIdentity = {
    provider: selectedRepo.provider,
    host: selectedRepo.host,
    owner: selectedRepo.owner,
    repository: selectedRepo.repository,
  }
  const source: CloneSource = {
    identity,
    target: { kind: 'host', repository: identity },
    label: selectedRepo.fullName,
    defaultFolderName: selectedRepo.repository,
    existingProjectPath: selectedRepo.existingProjectPath,
  }
  return source
}

function describeUrlSource(inspection: InspectCloneUrlResult | null) {
  if (inspection === null || !inspection.ok) {
    const none: CloneSource = {
      identity: null,
      target: null,
      label: '',
      defaultFolderName: '',
      existingProjectPath: null,
    }
    return none
  }
  const source: CloneSource = {
    identity: null,
    target: { kind: 'url', url: inspection.normalizedUrl },
    label: inspection.displayName,
    defaultFolderName: inspection.repositoryName,
    existingProjectPath: inspection.existingProjectPath,
  }
  return source
}

export function describeCloneSource(
  tab: CloneRepositoryTab,
  selectedRepo: CloneHostRepositoryItem | null,
  urlInspection: InspectCloneUrlResult | null,
) {
  return tab === 'host' ? describeHostSource(selectedRepo) : describeUrlSource(urlInspection)
}

/** A destination the Host can clone into, or adopt as it is. */
export function isSubmittableDestination(inspection: InspectCloneDestinationResult | null) {
  return inspection?.status === 'ready' || inspection?.status === 'existing-clone'
}

/** The folder check that applies: the client's own complaint first, else the Host's answer. */
export function resolveDestinationInspection(input: {
  readonly destinationIssue: string | null
  readonly hostInspection: InspectCloneDestinationResult | null
  readonly urlInspection: InspectCloneUrlResult | null
  readonly tab: CloneRepositoryTab
}) {
  if (input.destinationIssue !== null) {
    const invalid: InspectCloneDestinationResult = {
      status: 'invalid',
      fullPath: null,
      reason: input.destinationIssue,
    }
    return invalid
  }
  if (input.tab === 'host') return input.hostInspection
  return input.urlInspection?.ok ? (input.urlInspection.destination ?? null) : null
}
