import type { SkillCatalogResult } from '@shared/types/standards'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { queryKeys } from '@/queries/query-keys'
import {
  type SkillResourcesResult,
  type StandardsStatus,
  skillPreviewQueryOptions,
  skillResourcesQueryOptions,
} from '@/queries/skills'
import { api } from '@/shared/lib/ipc'
import { createPendingChanges, type PendingChanges } from '@/shared/lib/pending-changes'
import { useUIStore } from '@/shell/ui-store'

interface UseSkillsResult {
  standardsStatus: StandardsStatus | null
  catalog: SkillCatalogResult | null
  selectedSkillId: string | null
  previewMarkdown: string
  isLoading: boolean
  isRefreshing: boolean
  isPreviewLoading: boolean
  error: string | null
  refresh: () => Promise<void>
  selectSkill: (skillId: string) => void
  toggleSkill: (skillId: string, enabled: boolean) => Promise<void>
}

/**
 * The effective selection: the user's explicit pick while it still exists in the
 * catalog, otherwise the first skill. Derived per render rather than mirrored
 * into state via an effect, which would commit one render holding a selection
 * that no longer exists (react-doctor/no-adjust-state-on-prop-change).
 */
function resolveSelectedSkillId(
  projectPath: string | null,
  explicitSkillId: string | null,
  skills: readonly { readonly id: string }[],
) {
  if (projectPath === null) return null
  if (explicitSkillId && skills.some((skill) => skill.id === explicitSkillId)) {
    return explicitSkillId
  }
  return skills[0]?.id ?? null
}

function describeSkillsError(error: unknown, fallback: string) {
  return error instanceof Error && error.message.trim() ? error.message : fallback
}

/** Skill switches the Host has not answered, by project and skill. */
const skillSwitches = createPendingChanges<boolean>()

function skillSwitchKey(projectPath: string, skillId: string) {
  return JSON.stringify([projectPath, skillId])
}

/** The catalog with each switch where the person put it, before the Host answers. */
function withPendingSwitches(
  catalog: SkillCatalogResult | null,
  projectPath: string | null,
  pending: PendingChanges<boolean>,
) {
  if (!catalog || projectPath === null || pending.size === 0) return catalog
  return {
    ...catalog,
    skills: catalog.skills.map((skill) => {
      const enabled = pending.get(skillSwitchKey(projectPath, skill.id))?.value
      return enabled === undefined || enabled === skill.enabled ? skill : { ...skill, enabled }
    }),
  }
}

export function useSkills(projectPath: string | null) {
  const queryClient = useQueryClient()
  const [explicitSkillId, setExplicitSkillId] = useState<string | null>(null)
  const skillResourcesQuery = useQuery(skillResourcesQueryOptions(projectPath))

  const pendingSwitches = skillSwitches.usePendingChanges()
  const [toggleFailure, setToggleFailure] = useState<{
    readonly projectPath: string
    readonly error: unknown
  } | null>(null)

  const catalog = withPendingSwitches(
    skillResourcesQuery.data?.catalog ?? null,
    projectPath,
    pendingSwitches,
  )
  const standardsStatus = skillResourcesQuery.data?.standardsStatus ?? null
  const selectedSkillId = resolveSelectedSkillId(
    projectPath,
    explicitSkillId,
    catalog?.skills ?? [],
  )
  const selectedSkill = catalog?.skills.find((skill) => skill.id === selectedSkillId) ?? null
  const isPreviewEnabled =
    projectPath !== null &&
    selectedSkillId !== null &&
    selectedSkill !== null &&
    selectedSkill.loadStatus !== 'error'

  const previewQuery = useQuery(
    skillPreviewQueryOptions(projectPath, selectedSkillId, isPreviewEnabled),
  )

  /**
   * The switch moves at the click. A refusal puts back only this skill, with a toast and the
   * inline error; the catalog is read again once the last click on the skill has settled.
   */
  async function toggleSkill(skillId: string, enabled: boolean) {
    if (!projectPath) return
    const nextProjectPath = projectPath
    setToggleFailure(null)
    const accepted = await skillSwitches.change(skillSwitchKey(nextProjectPath, skillId), enabled, {
      send: () => api.setSkillEnabled(nextProjectPath, skillId, enabled),
      reread: () =>
        queryClient.invalidateQueries(
          { queryKey: queryKeys.skills(nextProjectPath), exact: true },
          { throwOnError: true },
        ),
      onFailure: (error) => {
        setToggleFailure({ projectPath: nextProjectPath, error })
        useUIStore
          .getState()
          .showToast(
            `Could not ${enabled ? 'enable' : 'disable'} the skill: ${describeSkillsError(error, 'Failed to update skill state.')}`,
            'error',
          )
      },
    })
    if (!accepted) return

    const refreshedResources = queryClient.getQueryData<SkillResourcesResult>(
      queryKeys.skills(projectPath),
    )
    const refreshedSkills = refreshedResources?.catalog.skills ?? []
    if (selectedSkillId === skillId && refreshedSkills.some((skill) => skill.id === skillId)) {
      await queryClient.invalidateQueries({
        queryKey: queryKeys.skillPreview(projectPath, skillId),
        exact: true,
      })
    }
  }

  async function refresh() {
    if (!projectPath) return

    await queryClient.invalidateQueries({ queryKey: queryKeys.skills(projectPath), exact: true })
    const refreshedResources = queryClient.getQueryData<SkillResourcesResult>(
      queryKeys.skills(projectPath),
    )
    const refreshedSkills = refreshedResources?.catalog.skills ?? []
    if (selectedSkillId && refreshedSkills.some((skill) => skill.id === selectedSkillId)) {
      await queryClient.invalidateQueries({
        queryKey: queryKeys.skillPreview(projectPath, selectedSkillId),
        exact: true,
      })
    }
  }

  function getErrorMessage() {
    if (skillResourcesQuery.error) {
      return describeSkillsError(skillResourcesQuery.error, 'Failed to load skills.')
    }
    if (previewQuery.error) {
      return describeSkillsError(previewQuery.error, 'Failed to load skill preview.')
    }
    if (toggleFailure?.projectPath === projectPath) {
      return describeSkillsError(toggleFailure.error, 'Failed to update skill state.')
    }
    return null
  }

  return {
    standardsStatus,
    catalog,
    selectedSkillId,
    previewMarkdown: previewQuery.data?.markdown ?? '',
    isLoading: skillResourcesQuery.isPending,
    isRefreshing: skillResourcesQuery.isFetching || previewQuery.isFetching,
    isPreviewLoading: previewQuery.isPending,
    error: getErrorMessage(),
    refresh,
    selectSkill: setExplicitSkillId,
    toggleSkill,
  } satisfies UseSkillsResult
}
