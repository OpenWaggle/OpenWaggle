import type {
  ExtensionContributionRegistryView,
  ExtensionManagerView,
  ExtensionPackageSummary,
} from '@shared/types/extensions'
import { type UseQueryResult, useQuery } from '@tanstack/react-query'
import { useState } from 'react'
import { useProviderStore } from '@/features/providers/state'
import { usePreferencesStore } from '@/features/settings/state'
import {
  extensionContributionsQueryOptions,
  extensionPackagesQueryOptions,
  useApplyExtensionPackageRemoveMutation,
  useSetExtensionEnabledMutation,
  useSetExtensionProjectDisabledMutation,
} from '@/queries/extensions'
import { runApprovedExtensionRemoveWorkflow } from './extension-remove-workflow'
import {
  describeExtensionControllerError,
  type ExtensionsSectionController,
  extensionControllerError,
  extensionMutationState,
  logMutationFailure,
  mutationSnapshot,
  packageScopeToMutationScope,
} from './extensions-section-controller-model'

async function refreshProviderModelsAfterExtensionMutation() {
  await useProviderStore.getState().loadProviderModels(usePreferencesStore.getState().settings)
}

export function useExtensionsSectionController(projectPaths: readonly string[]) {
  const extensionsQuery: UseQueryResult<ExtensionManagerView> = useQuery(
    extensionPackagesQueryOptions(projectPaths),
  )
  const contributionsQuery: UseQueryResult<ExtensionContributionRegistryView> = useQuery(
    extensionContributionsQueryOptions(projectPaths),
  )
  const enabledMutation = useSetExtensionEnabledMutation(projectPaths)
  const projectDisabledMutation = useSetExtensionProjectDisabledMutation(projectPaths)
  const removeMutation = useApplyExtensionPackageRemoveMutation(projectPaths)
  const [actionError, setActionError] = useState<string | null>(null)
  const view: ExtensionManagerView | null = extensionsQuery.data ?? null
  const contributionRegistry = contributionsQuery.data ?? null
  const mutationState = extensionMutationState({
    enabled: mutationSnapshot(enabledMutation),
    projectDisabled: mutationSnapshot(projectDisabledMutation),
    remove: mutationSnapshot(removeMutation),
  })
  const error =
    extensionControllerError({
      extensionsError: extensionsQuery.error,
      contributionsError: contributionsQuery.error,
      mutationLatestError: mutationState.latestError,
    }) ?? actionError

  async function refresh() {
    await Promise.all([extensionsQuery.refetch(), contributionsQuery.refetch()])
  }

  function resetMutations() {
    enabledMutation.reset()
    projectDisabledMutation.reset()
    removeMutation.reset()
  }

  async function runExtensionMutation({
    action,
    extensionPackage,
    projectPath,
    mutate,
  }: {
    readonly action: string
    readonly extensionPackage: ExtensionPackageSummary
    readonly projectPath: string | null
    readonly mutate: () => Promise<ExtensionManagerView>
  }) {
    resetMutations()
    setActionError(null)
    try {
      await mutate()
      await refreshProviderModelsAfterExtensionMutation()
    } catch (error) {
      setActionError(describeExtensionControllerError(error))
      logMutationFailure({
        action,
        extensionPackage,
        projectPath,
        viewProjectPaths: projectPaths,
        error,
      })
    }
  }

  async function setEnabled(extensionPackage: ExtensionPackageSummary, enabled: boolean) {
    await runExtensionMutation({
      action: 'setEnabled',
      extensionPackage,
      projectPath: null,
      mutate: () =>
        enabledMutation.mutateAsync({
          extensionId: extensionPackage.id,
          scope: packageScopeToMutationScope(extensionPackage),
          viewProjectPaths: projectPaths,
          enabled,
        }),
    })
  }

  async function setProjectDisabled(
    extensionPackage: ExtensionPackageSummary,
    projectPath: string,
    disabled: boolean,
  ) {
    const targetProjectPath = projectPath.trim()
    if (targetProjectPath.length === 0) {
      return
    }

    await runExtensionMutation({
      action: 'setProjectDisabled',
      extensionPackage,
      projectPath: targetProjectPath,
      mutate: () =>
        projectDisabledMutation.mutateAsync({
          extensionId: extensionPackage.id,
          scope: packageScopeToMutationScope(extensionPackage),
          viewProjectPaths: projectPaths,
          projectPath: targetProjectPath,
          disabled,
        }),
    })
  }

  async function remove(extensionPackage: ExtensionPackageSummary) {
    await runApprovedExtensionRemoveWorkflow({
      extensionPackage,
      projectPaths,
      resetMutations,
      applyRemove: removeMutation.mutateAsync,
      refreshProviderModels: refreshProviderModelsAfterExtensionMutation,
      setActionError,
    })
  }

  const controller: ExtensionsSectionController = {
    view,
    contributionRegistry,
    loading: extensionsQuery.isFetching || contributionsQuery.isFetching || mutationState.pending,
    updatingExtensionId: mutationState.updatingId,
    error,
    refresh,
    setEnabled,
    setProjectDisabled,
    remove,
  }
  return controller
}
