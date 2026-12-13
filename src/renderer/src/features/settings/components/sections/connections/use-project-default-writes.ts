import { useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { canonicalProjectPath } from '@/features/providers/state'
import { usePreferencesStore } from '@/features/settings/state'
import { api } from '@/shared/lib/ipc'
import { createRendererLogger } from '@/shared/lib/logger'
import { useUIStore } from '@/shell/ui-store'
import { projectFileDefaultsQueryKey } from '@/queries/project-file-defaults'

const logger = createRendererLogger('settings')

export type DefaultModelKey = 'personalDefaultModel' | 'sharedDefaultModel'
export type DefaultModelUpdate = Partial<Record<DefaultModelKey, string | null>>

export function reportFailure(error: unknown) {
  logger.warn('Failed to save a default model', { error: String(error) })
  useUIStore.getState().showToast("Couldn't save the default model. Try again.", 'error')
}

/**
 * The projects added in the section and the row writes. A write keys its row by the canonical path
 * the Host stored it under, so an added alias or symlink shows the saved value instead of a second,
 * empty row.
 */
export function useProjectDefaultWrites() {
  const setProjectDefaultModel = usePreferencesStore((state) => state.setProjectDefaultModel)
  const queryClient = useQueryClient()
  const [added, setAdded] = useState<readonly string[]>([])

  async function addProject() {
    const picked = await api.selectProjectFolder()
    if (!picked) return
    // A known alias is added under the canonical path its row is listed by.
    const path = canonicalProjectPath(usePreferencesStore.getState().settings, picked)
    setAdded((current) => [...new Set([...current, path])])
  }

  /** Resolves `true` once the write lands, `false` when it failed (and the toast said so). */
  function save(projectPath: string, update: DefaultModelUpdate, removeRow?: boolean) {
    if (Object.keys(update).length === 0) {
      setAdded((current) => current.filter((path) => path !== projectPath))
      return Promise.resolve(true)
    }
    return setProjectDefaultModel(projectPath, update)
      .then((storedPath) => {
        setAdded((current) => [
          ...new Set(
            current
              .map((path) => (path === projectPath ? storedPath : path))
              .filter((path) => !removeRow || path !== storedPath),
          ),
        ])
        return Promise.all(
          [...new Set([projectPath, storedPath])].map((path) =>
            queryClient.invalidateQueries({ queryKey: projectFileDefaultsQueryKey(path) }),
          ),
        )
      })
      .then(
        () => true,
        (error: unknown) => {
          reportFailure(error)
          return false
        },
      )
  }

  return { added, addProject, save }
}
