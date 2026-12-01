import type { ProviderInfo } from '@shared/types/llm'
import { SupportedModelId } from '@shared/types/brand'
import { useQueries, useQueryClient } from '@tanstack/react-query'
import { FolderPlus, Trash2 } from 'lucide-react'
import { useState } from 'react'
import { projectDefaultModel } from '@/features/providers/state'
import { useProviders } from '@/features/settings/hooks/useSettings'
import { usePreferencesStore } from '@/features/settings/state'
import { api } from '@/shared/lib/ipc'
import { createRendererLogger } from '@/shared/lib/logger'
import { Button } from '@/shared/ui/Button'
import { Select } from '@/shared/ui/Select'
import { useUIStore } from '@/shell/ui-store'
import {
  projectFileDefaultsQueryKey,
  projectFileDefaultsQueryOptions,
} from '@/queries/project-file-defaults'
import {
  DEFAULT_MODEL_LAYER_LABELS,
  DEFAULT_MODEL_SKIP_REASONS,
  DERIVED_DEFAULT_MODEL_LABEL,
  defaultModelCandidateProjects,
  projectLabel,
} from './default-model-section-model'
import { buildModelOptionGroups, catalogModelName } from './model-option-groups'

const logger = createRendererLogger('settings')
const NO_DEFAULT = ''

interface ModelSelectProps {
  readonly label: string
  readonly value: string
  readonly providerModels: readonly ProviderInfo[]
  /** Offers "None", which clears the default. */
  readonly clearable: boolean
  readonly onChange: (model: string | null) => void
}

/** The enabled models plus the current value, so the control always shows the real setting. */
function ModelSelect({ label, value, providerModels, clearable, onChange }: ModelSelectProps) {
  const enabledModels = usePreferencesStore((state) => state.settings.enabledModels)
  const groups = buildModelOptionGroups(enabledModels, providerModels, [value])
  return (
    <Select
      aria-label={label}
      value={value}
      selectSize="xs"
      className="w-full max-w-56"
      onChange={(event) => onChange(event.target.value === NO_DEFAULT ? null : event.target.value)}
    >
      {clearable ? <option value={NO_DEFAULT}>None</option> : null}
      {groups.map((group) => (
        <optgroup key={group.label} label={group.label}>
          {group.options.map((option) => (
            <option key={option.value} value={option.value}>
              {option.label}
            </option>
          ))}
        </optgroup>
      ))}
    </Select>
  )
}

function reportFailure(error: unknown) {
  logger.warn('Failed to save a default model', { error: String(error) })
  useUIStore.getState().showToast("Couldn't save the default model. Try again.", 'error')
}

interface DefaultModelUpdate {
  personalDefaultModel?: string | null
  sharedDefaultModel?: string | null
}

interface ProjectDefaultRowProps {
  readonly projectPath: string
  readonly sharedDefaultModel: string | undefined
  readonly providers: Readonly<Record<string, boolean | readonly string[]>> | undefined
  readonly providerModels: readonly ProviderInfo[]
  readonly onSave: (update: DefaultModelUpdate) => void
  /** Clears the columns that are set; none set only drops the row. */
  readonly onRemove: (update: DefaultModelUpdate) => void
}

function ProjectDefaultRow({
  projectPath,
  sharedDefaultModel,
  providers,
  providerModels,
  onSave,
  onRemove,
}: ProjectDefaultRowProps) {
  const settings = usePreferencesStore((state) => state.settings)
  const personal = settings.selectedModelsByProject[projectPath] ?? NO_DEFAULT
  const resolution = projectDefaultModel({
    providerModels,
    settings,
    projectPath,
    ...(providers === undefined ? {} : { projectProviderOverride: providers }),
    ...(sharedDefaultModel === undefined ? {} : { sharedDefaultModel }),
  })
  const source =
    resolution.layer === null
      ? DERIVED_DEFAULT_MODEL_LABEL
      : DEFAULT_MODEL_LAYER_LABELS[resolution.layer]
  return (
    <tr className="border-t border-border align-top">
      <th scope="row" className="px-4 py-2 text-left font-normal">
        <span className="block truncate text-text-primary">{projectLabel(projectPath)}</span>
        <span className="block truncate text-text-tertiary">{projectPath}</span>
      </th>
      <td className="px-2 py-2">
        <ModelSelect
          label={`Personal default for ${projectPath}`}
          value={personal}
          providerModels={providerModels}
          clearable
          onChange={(model) => onSave({ personalDefaultModel: model })}
        />
      </td>
      <td className="px-2 py-2">
        <ModelSelect
          label={`Shared default for ${projectPath}`}
          value={sharedDefaultModel ?? NO_DEFAULT}
          providerModels={providerModels}
          clearable
          onChange={(model) => onSave({ sharedDefaultModel: model })}
        />
      </td>
      <td className="px-2 py-2 text-text-secondary">
        <span className="block">
          {catalogModelName(providerModels, resolution.modelId)} · {source}
        </span>
        {resolution.skipped.map((skipped) => (
          <span key={skipped.layer} className="block text-warning-text">
            {DEFAULT_MODEL_LAYER_LABELS[skipped.layer]} (
            {catalogModelName(providerModels, skipped.modelId)}) skipped:{' '}
            {DEFAULT_MODEL_SKIP_REASONS[skipped.reason]}
          </span>
        ))}
      </td>
      <td className="px-4 py-2 text-right">
        <Button
          variant="secondary"
          className="px-2"
          aria-label={`Remove default models for ${projectPath}`}
          onClick={() =>
            // Only the columns that are set: clearing a personal default never touches the repository.
            onRemove({
              ...(personal === NO_DEFAULT ? {} : { personalDefaultModel: null }),
              ...(sharedDefaultModel === undefined ? {} : { sharedDefaultModel: null }),
            })
          }
        >
          <Trash2 className="size-3.5" />
        </Button>
      </td>
    </tr>
  )
}

/**
 * The projects added in the section and the row writes. A write keys its row by the canonical path
 * the Host stored it under, so an added alias or symlink shows the saved value instead of a second,
 * empty row.
 */
function useProjectDefaultWrites() {
  const setProjectDefaultModel = usePreferencesStore((state) => state.setProjectDefaultModel)
  const queryClient = useQueryClient()
  const [added, setAdded] = useState<readonly string[]>([])

  async function addProject() {
    const picked = await api.selectProjectFolder()
    if (picked) setAdded((current) => [...new Set([...current, picked])])
  }

  function save(projectPath: string, update: DefaultModelUpdate, removeRow = false) {
    void setProjectDefaultModel(projectPath, update)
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
      .catch(reportFailure)
  }

  function remove(projectPath: string, update: DefaultModelUpdate) {
    if (Object.keys(update).length > 0) save(projectPath, update, true)
    else setAdded((current) => current.filter((path) => path !== projectPath))
  }

  return { added, addProject, save, remove }
}

/**
 * The deliberate defaults new Sessions start on (ADR 0074): the app-wide Default model, and per
 * project a personal default (this person only) or a shared one (committed in the project's
 * settings file). In use names what a new Session there starts on and any default it skipped.
 */
export function DefaultModelSection() {
  const settings = usePreferencesStore((state) => state.settings)
  const setSelectedModel = usePreferencesStore((state) => state.setSelectedModel)
  const { providerModels } = useProviders()
  const { added, addProject, save, remove } = useProjectDefaultWrites()
  const candidates = defaultModelCandidateProjects(settings, added)
  const files = useQueries({
    queries: candidates.map((projectPath) => projectFileDefaultsQueryOptions(projectPath)),
  })
  const addedPaths = new Set(added)
  const rows = candidates.flatMap((projectPath, index) => {
    const file = files[index]?.data
    const listed =
      addedPaths.has(projectPath) ||
      settings.selectedModelsByProject[projectPath] !== undefined ||
      file?.sharedDefaultModel !== undefined
    return listed ? [{ projectPath, file }] : []
  })

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-end justify-between gap-x-4 gap-y-1">
        <div className="space-y-1">
          <h3 className="text-base font-semibold text-text-primary">Default model</h3>
          <p className="max-w-180 text-xs leading-5 text-text-tertiary">
            The model a new session starts on when nothing else names one. A project can set its
            own, for you only or shared with everyone through its{' '}
            <code className="text-text-secondary">.openwaggle/settings.json</code>. A default you
            cannot run is skipped for the next one.
          </p>
        </div>
        <Button variant="secondary" onClick={() => void addProject()}>
          <FolderPlus className="size-3.5" />
          Add project
        </Button>
      </div>
      <div className="flex items-center justify-between gap-4 rounded-lg border border-border bg-bg px-4 py-3">
        <span className="text-xs font-medium text-text-primary">All projects</span>
        <ModelSelect
          label="Default model for all projects"
          value={settings.selectedModel}
          providerModels={providerModels}
          clearable={false}
          onChange={(model) => {
            if (model) void setSelectedModel(SupportedModelId(model)).catch(reportFailure)
          }}
        />
      </div>
      {rows.length > 0 ? (
        <div className="overflow-hidden rounded-lg border border-border bg-bg">
          <table className="w-full table-fixed text-xs">
            <thead className="text-left text-text-tertiary">
              <tr>
                <th scope="col" className="px-4 py-2 font-medium">
                  Project
                </th>
                <th scope="col" className="px-2 py-2 font-medium">
                  Only me
                </th>
                <th scope="col" className="px-2 py-2 font-medium">
                  Shared
                </th>
                <th scope="col" className="px-2 py-2 font-medium">
                  In use
                </th>
                <th scope="col" className="w-20 px-4 py-2 text-right font-medium">
                  Remove
                </th>
              </tr>
            </thead>
            <tbody>
              {rows.map(({ projectPath, file }) => (
                <ProjectDefaultRow
                  key={projectPath}
                  projectPath={projectPath}
                  sharedDefaultModel={file?.sharedDefaultModel}
                  providers={file?.providers}
                  providerModels={providerModels}
                  onSave={(update) => save(projectPath, update)}
                  onRemove={(update) => remove(projectPath, update)}
                />
              ))}
            </tbody>
          </table>
        </div>
      ) : null}
    </div>
  )
}
