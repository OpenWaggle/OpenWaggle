import type { ProviderInfo } from '@shared/types/llm'
import type { ProjectPreferencesPayload } from '@shared/types/openwaggle-api-project'
import { SupportedModelId } from '@shared/types/brand'
import { useQueries } from '@tanstack/react-query'
import { FolderPlus, Trash2 } from 'lucide-react'
import { useRef, useState } from 'react'
import { canonicalProjectPath, projectDefaultModel } from '@/features/providers/state'
import { useProviders } from '@/features/settings/hooks/useSettings'
import { usePreferencesStore } from '@/features/settings/state'
import { projectName } from '@/shared/lib/format'
import { Button } from '@/shared/ui/Button'
import { Select } from '@/shared/ui/Select'
import {
  projectFileDefaultsQueryOptions,
  projectProviderModelsQueryOptions,
} from '@/queries/project-file-defaults'
import {
  DEFAULT_MODEL_LAYER_LABELS,
  DEFAULT_MODEL_SKIP_REASONS,
  defaultModelCandidateProjects,
  inUseLabel,
} from './default-model-section-model'
import { catalogModelName } from './model-option-groups'
import { ModelOptgroups } from './ModelOptgroups'
import {
  type DefaultModelKey,
  type DefaultModelUpdate,
  reportFailure,
  useProjectDefaultWrites,
} from './use-project-default-writes'

const NO_DEFAULT = ''
/** The Shared control's value while the file holds a `defaultModel` that is no model reference. */
const INVALID_DEFAULT = 'invalid'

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
      {!clearable && !value ? (
        <option value={NO_DEFAULT} disabled>
          No default set
        </option>
      ) : null}
      <ModelOptgroups providerModels={providerModels} current={[value]} />
    </Select>
  )
}

interface ProjectDefaultRowProps {
  readonly projectPath: string
  /** What the project's settings file says, once loaded. */
  readonly file: ProjectPreferencesPayload | null | undefined
  readonly providerModels: readonly ProviderInfo[]
  /** The project's own catalog, which decides what can run there; empty until it loads. */
  readonly catalog: readonly ProviderInfo[]
  /** Writes `update`; `removeRow` also drops the row, and with nothing to clear only does that. */
  readonly onSave: (update: DefaultModelUpdate, removeRow?: boolean) => void
}

function ProjectDefaultRow(props: ProjectDefaultRowProps) {
  const { projectPath, file, providerModels, catalog, onSave } = props
  const settings = usePreferencesStore((state) => state.settings)
  const [confirming, setConfirming] = useState(false)
  const removeButton = useRef<HTMLButtonElement>(null)
  const values = {
    personalDefaultModel: settings.selectedModelsByProject[projectPath] || undefined,
    sharedDefaultModel: file?.sharedDefaultModel,
  }
  // A `defaultModel` that is no model reference is never applied, but stays visible to be cleared.
  const sharedInvalid = file?.sharedDefaultModelInvalid === true
  const resolution = projectDefaultModel({
    providerModels: catalog,
    settings,
    projectPath,
    projectProviderOverride: file?.providers,
    sharedDefaultModel: values.sharedDefaultModel,
  })
  const modelNames = [...catalog, ...providerModels]
  // Only the columns that are set: clearing a personal default never touches the repository.
  function remove() {
    const update: DefaultModelUpdate = {}
    for (const [key] of DEFAULT_COLUMNS) if (values[key] !== undefined) update[key] = null
    if (sharedInvalid) update.sharedDefaultModel = null
    onSave(update, true)
  }
  return (
    <>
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
            {inUseLabel(resolution, (modelId) => catalogModelName(modelNames, modelId))}
          </span>
          {resolution.skipped.map((skipped) => (
            <span key={skipped.layer} className="block text-warning-text">
              {DEFAULT_MODEL_LAYER_LABELS[skipped.layer]} (
              {catalogModelName(modelNames, skipped.modelId)}) skipped:{' '}
              {DEFAULT_MODEL_SKIP_REASONS[skipped.reason]}
            </span>
          ))}
        </td>
        <td className="px-4 py-2 text-right">
          <Button
            ref={removeButton}
            variant="secondary"
            className="px-2"
            aria-label={`Remove default models for ${projectPath}`}
            onClick={() => {
              // A shared default is committed for everyone, so clearing it asks first.
              if (values.sharedDefaultModel !== undefined || sharedInvalid) setConfirming(true)
              else remove()
            }}
          >
            <Trash2 className="size-3.5" />
          </Button>
        </td>
      </tr>
      {confirming ? (
        <tr>
          <td colSpan={TABLE_COLUMNS.length} className="space-x-1.5 px-4 pb-2 text-right">
            <span role="alert" className="text-xs text-error-text">
              Remove the shared default from this project's .openwaggle/settings.json? It changes
              the default for everyone who uses that file.
            </span>
            {/* Focus moves to the choice the question asks for, and back to Remove on Cancel. */}
            <Button variant="danger" size="xs" autoFocus onClick={remove}>
              Remove shared default
            </Button>
            <Button
              variant="ghost"
              size="xs"
              onClick={() => {
                setConfirming(false)
                removeButton.current?.focus()
              }}
            >
              Cancel
            </Button>
          </td>
        </tr>
      ) : null}
    </>
  )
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
  const openProject = settings.projectPath && canonicalProjectPath(settings, settings.projectPath)
  const rows = candidates.flatMap((projectPath, index) => {
    const file = files[index]?.data
    const listed =
      addedPaths.has(projectPath) ||
      settings.selectedModelsByProject[projectPath] !== undefined ||
      file?.sharedDefaultModel !== undefined ||
      file?.sharedDefaultModelInvalid === true
    return listed ? [{ projectPath, file }] : []
  })
  // Each other project's own catalog; the open project's is the one already loaded.
  const signedIn = providerModels.flatMap((group) =>
    group.auth.configured ? [group.provider] : [],
  )
  const catalogs = useQueries({
    queries: rows.map(({ projectPath }) => ({
      ...projectProviderModelsQueryOptions(projectPath, signedIn.join(',')),
      enabled: projectPath !== openProject,
    })),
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
              {rows.map(({ projectPath, file }, index) => (
                <ProjectDefaultRow
                  key={projectPath}
                  projectPath={projectPath}
                  file={file}
                  providerModels={providerModels}
                  catalog={
                    projectPath === openProject ? providerModels : (catalogs[index]?.data ?? [])
                  }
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
