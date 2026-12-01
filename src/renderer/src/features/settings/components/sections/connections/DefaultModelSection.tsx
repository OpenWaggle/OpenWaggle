import type { ProviderInfo } from '@shared/types/llm'
import type { ProjectPreferencesPayload } from '@shared/types/openwaggle-api-project'
import { SupportedModelId } from '@shared/types/brand'
import { useQueries, useQueryClient } from '@tanstack/react-query'
import { FolderPlus, Trash2 } from 'lucide-react'
import { useState } from 'react'
import { canonicalProjectPath, projectDefaultModel } from '@/features/providers/state'
import { useProviders } from '@/features/settings/hooks/useSettings'
import { usePreferencesStore } from '@/features/settings/state'
import { projectName } from '@/shared/lib/format'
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
} from './default-model-section-model'
import { catalogModelName } from './model-option-groups'
import { ModelOptgroups } from './ModelOptgroups'

const logger = createRendererLogger('settings')
const NO_DEFAULT = ''
/** The Shared control's value while the file holds a `defaultModel` that is no model reference. */
const INVALID_DEFAULT = 'invalid'

type DefaultModelKey = 'personalDefaultModel' | 'sharedDefaultModel'
type DefaultModelUpdate = Partial<Record<DefaultModelKey, string | null>>

/** A project row's two default columns: the update each writes and the name of its control. */
const DEFAULT_COLUMNS = [
  ['personalDefaultModel', 'Personal'],
  ['sharedDefaultModel', 'Shared'],
] as const satisfies readonly (readonly [DefaultModelKey, string])[]

/** The project table's columns: the header and its padding. */
const TABLE_COLUMNS = [
  ['Project', 'px-4'],
  [DEFAULT_MODEL_LAYER_LABELS.personal, 'px-2'],
  [DEFAULT_MODEL_LAYER_LABELS.shared, 'px-2'],
  ['In use', 'px-2'],
  ['Remove', 'w-20 px-4 text-right'],
] as const

interface ModelSelectProps {
  readonly label: string
  readonly value: string
  readonly providerModels: readonly ProviderInfo[]
  /** Offers "None", which clears the default. */
  readonly clearable?: boolean
  /** The stored value is no model reference: shown as such until a choice replaces it. */
  readonly invalid?: boolean
  readonly onChange: (model: string | null) => void
}

/** The enabled models plus the current value, so the control always shows the real setting. */
function ModelSelect(props: ModelSelectProps) {
  const { label, value, providerModels, clearable, invalid, onChange } = props
  return (
    <Select
      aria-label={label}
      value={invalid ? INVALID_DEFAULT : value}
      selectSize="xs"
      className="w-full max-w-56"
      onChange={(event) => onChange(event.target.value || null)}
    >
      {invalid ? (
        <option value={INVALID_DEFAULT} disabled>
          Invalid value
        </option>
      ) : null}
      {clearable ? <option value={NO_DEFAULT}>None</option> : null}
      <ModelOptgroups providerModels={providerModels} current={[value]} />
    </Select>
  )
}

function reportFailure(error: unknown) {
  logger.warn('Failed to save a default model', { error: String(error) })
  useUIStore.getState().showToast("Couldn't save the default model. Try again.", 'error')
}

interface ProjectDefaultRowProps {
  readonly projectPath: string
  /** What the project's settings file says, once loaded. */
  readonly file: ProjectPreferencesPayload | null | undefined
  readonly providerModels: readonly ProviderInfo[]
  /** Writes `update`; `removeRow` also drops the row, and with nothing to clear only does that. */
  readonly onSave: (update: DefaultModelUpdate, removeRow?: boolean) => void
}

function ProjectDefaultRow({ projectPath, file, providerModels, onSave }: ProjectDefaultRowProps) {
  const settings = usePreferencesStore((state) => state.settings)
  const values = {
    personalDefaultModel: settings.selectedModelsByProject[projectPath] || undefined,
    sharedDefaultModel: file?.sharedDefaultModel,
  }
  // A `defaultModel` that is no model reference is never applied, but stays visible to be cleared.
  const sharedInvalid = file?.sharedDefaultModelInvalid === true
  const resolution = projectDefaultModel({
    providerModels,
    settings,
    projectPath,
    projectProviderOverride: file?.providers,
    sharedDefaultModel: values.sharedDefaultModel,
  })
  return (
    <tr className="border-t border-border align-top">
      <th scope="row" className="px-4 py-2 text-left font-normal">
        <span className="block truncate text-text-primary">{projectName(projectPath)}</span>
        <span className="block truncate text-text-tertiary">{projectPath}</span>
      </th>
      {DEFAULT_COLUMNS.map(([key, name]) => {
        const invalid = key === 'sharedDefaultModel' && sharedInvalid
        return (
          <td key={key} className="px-2 py-2">
            <ModelSelect
              label={`${name} default for ${projectPath}`}
              value={values[key] ?? NO_DEFAULT}
              providerModels={providerModels}
              clearable
              invalid={invalid}
              onChange={(model) => onSave({ [key]: model })}
            />
            {invalid ? (
              <span className="mt-1 block text-warning-text">
                Invalid value in .openwaggle/settings.json
              </span>
            ) : null}
          </td>
        )
      })}
      <td className="px-2 py-2 text-text-secondary">
        <span className="block">
          {catalogModelName(providerModels, resolution.modelId)} ·{' '}
          {resolution.layer === null
            ? DERIVED_DEFAULT_MODEL_LABEL
            : DEFAULT_MODEL_LAYER_LABELS[resolution.layer]}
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
          onClick={() => {
            // Only the columns that are set: clearing a personal default never touches the repository.
            const update: DefaultModelUpdate = {}
            for (const [key] of DEFAULT_COLUMNS) if (values[key] !== undefined) update[key] = null
            if (sharedInvalid) update.sharedDefaultModel = null
            onSave(update, true)
          }}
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
    if (!picked) return
    // A known alias is added under the canonical path its row is listed by.
    const path = canonicalProjectPath(usePreferencesStore.getState().settings, picked)
    setAdded((current) => [...new Set([...current, path])])
  }

  function save(projectPath: string, update: DefaultModelUpdate, removeRow?: boolean) {
    if (Object.keys(update).length === 0) {
      setAdded((current) => current.filter((path) => path !== projectPath))
      return
    }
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

  return { added, addProject, save }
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
  const { added, addProject, save } = useProjectDefaultWrites()
  const candidates = defaultModelCandidateProjects(settings, added)
  const files = useQueries({ queries: candidates.map(projectFileDefaultsQueryOptions) })
  const addedPaths = new Set(added)
  const rows = candidates.flatMap((projectPath, index) => {
    const file = files[index]?.data
    const listed =
      addedPaths.has(projectPath) ||
      settings.selectedModelsByProject[projectPath] !== undefined ||
      file?.sharedDefaultModel !== undefined ||
      file?.sharedDefaultModelInvalid === true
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
        <span className="text-xs font-medium text-text-primary">
          {DEFAULT_MODEL_LAYER_LABELS.app}
        </span>
        <ModelSelect
          label="Default model for all projects"
          value={settings.selectedModel}
          providerModels={providerModels}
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
                {TABLE_COLUMNS.map(([header, padding]) => (
                  <th key={header} scope="col" className={`${padding} py-2 font-medium`}>
                    {header}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map(({ projectPath, file }) => (
                <ProjectDefaultRow
                  key={projectPath}
                  projectPath={projectPath}
                  file={file}
                  providerModels={providerModels}
                  onSave={(update, removeRow) => save(projectPath, update, removeRow)}
                />
              ))}
            </tbody>
          </table>
        </div>
      ) : null}
    </div>
  )
}
