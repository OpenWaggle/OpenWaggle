import { PARALLEL_WAGGLE_WORKSPACE_MODES } from '@shared/constants/parallel-waggle'
import type { ParallelWaggleWorkspaceMode } from '@shared/types/parallel-waggle'
import { useNavigate } from '@tanstack/react-router'
import { ChevronDown, Plus } from 'lucide-react'
import { Button } from '@/shared/ui/Button'
import { SegmentedRadioGroup } from '@/shared/ui/SegmentedRadioGroup'
import { Select } from '@/shared/ui/Select'
import { ToggleSwitch } from '@/shared/ui/ToggleSwitch'
import { useComposerProjectPath } from '../../hooks/useComposerProjectPath'
import { useDockModels } from '../../hooks/useDockModels'
import { useParallelWaggleEdits } from '../../hooks/useParallelWaggleEdits'
import { useParallelWaggleSettings } from '../../hooks/useParallelWaggleSettings'
import { parallelOptionsLabel, type ParallelWaggleDraft } from '../../lib/parallel-waggle-draft'
import { canAddPromptVariant, withVariantAdded } from '../../lib/parallel-waggle-variants'
import { DockPopover } from './DockPopover'
import { applyVariantTransition } from './ParallelVariantTabs'
import {
  DOCK_FIELD_CLASS,
  DOCK_QUIET_BUTTON_CLASS,
  DOCK_SEPARATOR_CLASS,
  DOCK_STACKED_FIELD_CLASS,
  DOCK_WIDE_POPOVER_CLASS,
} from './dock-styles'

const WORKSPACE_LABEL = {
  'separate-worktrees': 'Separate worktrees',
  'shared-folder': 'Shared folder',
} as const satisfies Record<ParallelWaggleWorkspaceMode, string>

const WORKSPACE_OPTIONS = PARALLEL_WAGGLE_WORKSPACE_MODES.map((value) => ({
  value,
  label: WORKSPACE_LABEL[value],
}))

/**
 * The trailing button of the Parallel dock, "Separate worktrees · Fuse later". Its popover
 * overrides the Waggle Mode page's defaults for this message only; the saved defaults stay.
 */
export function ParallelOptionsPopover({ draft }: { readonly draft: ParallelWaggleDraft }) {
  const chat = useComposerProjectPath() === null
  const { settings } = useParallelWaggleSettings(draft)
  const edit = useParallelWaggleEdits()
  const navigate = useNavigate()
  const { models } = useDockModels()
  return (
    <DockPopover
      ariaLabel="Options for this message"
      className={DOCK_WIDE_POPOVER_CLASS}
      placement="top-end"
      trigger={({ toggle }) => (
        <Button variant="unstyled" className={DOCK_QUIET_BUTTON_CLASS} onClick={toggle}>
          <span className="min-w-0 truncate">{parallelOptionsLabel(settings, chat)}</span>
          <ChevronDown aria-hidden="true" className="size-3 shrink-0" />
        </Button>
      )}
    >
      {(close) => (
        <>
          {chat ? null : (
            <div className={DOCK_STACKED_FIELD_CLASS}>
              <span className="text-text-secondary">Where attempts run</span>
              <SegmentedRadioGroup
                fullWidth
                label="Where attempts run"
                options={WORKSPACE_OPTIONS}
                value={settings.workspace}
                onSelect={(workspace) =>
                  edit((current) => ({
                    ...current,
                    overrides: { ...current.overrides, workspace },
                  }))
                }
              />
            </div>
          )}
          <div className={DOCK_FIELD_CLASS}>
            <span className="text-text-secondary">Fuse automatically</span>
            <ToggleSwitch
              size="compact"
              label="Fuse automatically"
              checked={settings.autoFuse}
              onCheckedChange={(autoFuse) =>
                edit((current) => ({
                  ...current,
                  overrides: { ...current.overrides, autoFuse },
                }))
              }
            />
          </div>
          {settings.autoFuse ? (
            <div className={DOCK_FIELD_CLASS}>
              <label htmlFor="parallel-fusion-model" className="text-text-secondary">
                Fusion model
              </label>
              <Select
                id="parallel-fusion-model"
                selectSize="xs"
                className="max-w-40"
                value={settings.fusionModel ?? ''}
                onChange={(event) => {
                  const fusionModel = models.find((model) => model.id === event.target.value)?.id
                  if (fusionModel) {
                    edit((current) => ({
                      ...current,
                      overrides: { ...current.overrides, fusionModel },
                    }))
                  }
                }}
              >
                {settings.fusionModel === null ? <option value="">Choose a model</option> : null}
                {models.map((model) => (
                  <option key={model.id} value={model.id}>
                    {model.name}
                  </option>
                ))}
              </Select>
            </div>
          ) : null}
          <div className={DOCK_SEPARATOR_CLASS} />
          <div className={DOCK_FIELD_CLASS}>
            <span className="text-text-secondary">Prompt variants</span>
            <Button
              variant="secondary"
              size="xs"
              disabled={!canAddPromptVariant(draft)}
              onClick={() => {
                applyVariantTransition((current, text) => withVariantAdded(current, text))
                close()
              }}
            >
              <Plus aria-hidden="true" className="size-3" />
              Add prompt variant
            </Button>
          </div>
          <div className={DOCK_SEPARATOR_CLASS} />
          <div className="flex items-center justify-between gap-2 px-2.5 py-1.5 text-xs text-text-tertiary">
            <span>For this message only.</span>
            <Button
              variant="link"
              size="none"
              className="text-xs"
              onClick={() => {
                close()
                void navigate({ to: '/pages/$page', params: { page: 'waggle' } })
              }}
            >
              Change defaults
            </Button>
          </div>
        </>
      )}
    </DockPopover>
  )
}
