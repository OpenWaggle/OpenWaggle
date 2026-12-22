import { useNavigate } from '@tanstack/react-router'
import { ChevronDown } from 'lucide-react'
import { Button } from '@/shared/ui/Button'
import { Select } from '@/shared/ui/Select'
import { ToggleSwitch } from '@/shared/ui/ToggleSwitch'
import { useDockModels } from '../../hooks/useDockModels'
import { useParallelWaggleEdits } from '../../hooks/useParallelWaggleEdits'
import { useParallelWaggleSettings } from '../../hooks/useParallelWaggleSettings'
import { parallelFuseLabel, type ParallelWaggleDraft } from '../../lib/parallel-waggle-draft'
import { DockPopover } from './DockPopover'
import {
  DOCK_FIELD_CLASS,
  DOCK_QUIET_BUTTON_CLASS,
  DOCK_SEPARATOR_CLASS,
  DOCK_WIDE_POPOVER_CLASS,
} from './dock-styles'

/**
 * The control at the end of the Parallel band, "Fuse later" or "Auto-fuse". Its popover overrides
 * the Waggle Mode page's fuse defaults for this message only; the saved defaults stay.
 */
export function ParallelFusePopover({ draft }: { readonly draft: ParallelWaggleDraft }) {
  const { settings } = useParallelWaggleSettings(draft)
  const edit = useParallelWaggleEdits()
  const navigate = useNavigate()
  const { models } = useDockModels()
  return (
    <DockPopover
      ariaLabel="Fuse options for this message"
      className={DOCK_WIDE_POPOVER_CLASS}
      placement="top-end"
      trigger={({ toggle }) => (
        <Button
          variant="unstyled"
          className={`${DOCK_QUIET_BUTTON_CLASS} shrink-0`}
          title="Fuse the finished attempts: later, or automatically"
          onClick={toggle}
        >
          <span className="min-w-0 truncate">{parallelFuseLabel(settings)}</span>
          <ChevronDown aria-hidden="true" className="size-3 shrink-0" />
        </Button>
      )}
    >
      {(close) => (
        <>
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
