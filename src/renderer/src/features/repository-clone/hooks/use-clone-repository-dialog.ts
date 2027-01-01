import type { CloneHostRepositoryItem, CloneHostSummary } from '@shared/types/repository-clone'
import { useNavigate } from '@tanstack/react-router'
import { useState } from 'react'
import { clientDestinationIssue, joinDestinationPreview } from '../model/clone-destination'
import {
  type CloneRepositoryTab,
  describeCloneSource,
  isSubmittableDestination,
  resolveDestinationInspection,
} from '../model/clone-source'
import { useHostDestinationInspection, useUrlInspection } from './use-clone-destination-inspector'
import { useCloneDestinationFields } from './use-clone-destination-fields'
import { useCloneHostPicker } from './use-clone-host-picker'
import { useCloneSubmit } from './use-clone-submit'

export type { CloneRepositoryTab }

/** The tab in use: the person's pick, else From URL when no host is connected, else From host. */
function resolveTab(picked: CloneRepositoryTab | null, hostsLoaded: boolean, hostCount: number) {
  if (picked !== null) return picked
  return hostsLoaded && hostCount === 0 ? 'url' : 'host'
}

/** State and handlers of the Clone a repository dialog (#702 story 67). */
export function useCloneRepositoryDialog(onClose: () => void) {
  const navigate = useNavigate()
  const [pickedTab, setPickedTab] = useState<CloneRepositoryTab | null>(null)
  const [urlInput, setUrlInput] = useState('')
  const [submitError, setSubmitError] = useState<string | null>(null)

  const submit = useCloneSubmit({ onClose, onError: setSubmitError })
  const fields = useCloneDestinationFields(submit.submitting, setSubmitError)
  const hostPicker = useCloneHostPicker(pickedTab !== 'url')
  const tab = resolveTab(
    pickedTab,
    hostPicker.hostsState.loaded,
    hostPicker.hostsState.hosts.length,
  )
  const urlState = useUrlInspection({
    active: tab === 'url',
    urlInput,
    parentDirectory: fields.parentDirectory,
    folderName: fields.folderName,
  })
  const source = describeCloneSource(tab, hostPicker.selectedRepo, urlState.inspection)

  const folderName = fields.folderName.length > 0 ? fields.folderName : source.defaultFolderName
  const destinationIssue = clientDestinationIssue(fields.parentDirectory, folderName)
  const hostInspection = useHostDestinationInspection({
    active: tab === 'host' && source.existingProjectPath === null,
    repository: source.identity,
    parentDirectory: fields.parentDirectory,
    folderName,
  })
  const destinationInspection = resolveDestinationInspection({
    tab,
    destinationIssue,
    hostInspection: hostInspection.inspection,
    urlInspection: urlState.inspection,
  })
  const destinationPending =
    tab === 'host'
      ? hostInspection.inspecting
      : urlState.inspecting || (source.target !== null && destinationInspection === null)
  const inspectingDestination =
    source.existingProjectPath === null && destinationIssue === null && destinationPending
  const canClone =
    !submit.submitting &&
    source.target !== null &&
    source.existingProjectPath === null &&
    !inspectingDestination &&
    isSubmittableDestination(destinationInspection)

  function updateFeedback(update: () => void) {
    update()
    setSubmitError(null)
  }

  return {
    tab,
    hostsState: hostPicker.hostsState,
    activeHost: hostPicker.activeHost,
    searchQuery: hostPicker.searchQuery,
    repositoriesResult: hostPicker.repositoriesResult,
    loadingRepositories: hostPicker.loadingRepositories,
    selectedRepo: hostPicker.selectedRepo,
    urlInput,
    urlInspection: urlState.inspection,
    inspectingUrl: urlState.inspecting,
    parentDirectory: fields.parentDirectory,
    folderName,
    folderPlaceholder: source.defaultFolderName || 'repository',
    fullPathPreview:
      destinationInspection?.fullPath ?? joinDestinationPreview(fields.parentDirectory, folderName),
    repositoryLabel: source.label,
    existingProjectPath: source.existingProjectPath,
    destinationInspection,
    inspectingDestination,
    targetSelected: source.target !== null,
    submitting: submit.submitting,
    submitError,
    canClone,
    selectTab: (next: CloneRepositoryTab) => updateFeedback(() => setPickedTab(next)),
    selectHost: (host: CloneHostSummary) => updateFeedback(() => hostPicker.selectHost(host)),
    setSearchQuery: hostPicker.setSearchQuery,
    selectRepository: (repo: CloneHostRepositoryItem) =>
      updateFeedback(() => {
        hostPicker.setSelectedRepo(repo)
        fields.suggestFolderName(repo.repository)
      }),
    updateUrl: (value: string) => updateFeedback(() => setUrlInput(value)),
    updateParentDirectory: fields.updateParentDirectory,
    updateFolderName: fields.updateFolderName,
    chooseParentDirectory: fields.chooseParentDirectory,
    openExistingProject: () => {
      if (source.existingProjectPath !== null) {
        void submit.openExistingProject(source.existingProjectPath)
      }
    },
    openSourceControlSettings: () => {
      onClose()
      void navigate({ to: '/settings' })
    },
    submitClone: () => {
      if (!canClone || source.target === null) return
      void submit.startClone({
        target: source.target,
        parentDirectory: fields.parentDirectory,
        folderName,
      })
    },
  }
}
