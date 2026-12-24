import type { Lineup } from '@shared/types/parallel-waggle'
import { Check, ChevronDown, Star } from 'lucide-react'
import { useState } from 'react'
import { projectName } from '@/shared/lib/format'
import { Button } from '@/shared/ui/Button'
import { DENSE_MENU_ITEM_CLASS } from '@/shared/ui/menu-styles'
import { Popover } from '@/shared/ui/Popover'
import type { useDefaultLineups } from '../../../hooks/useDefaultLineups'

type DefaultLineups = ReturnType<typeof useDefaultLineups>

function MenuChoice({
  checked,
  disabled,
  title,
  description,
  onChoose,
}: {
  readonly checked: boolean
  readonly disabled?: boolean
  readonly title: string
  readonly description: string
  readonly onChoose: () => void
}) {
  return (
    <Button
      variant="unstyled"
      role="menuitemcheckbox"
      aria-checked={checked}
      disabled={disabled}
      className={`${DENSE_MENU_ITEM_CLASS} items-start`}
      onClick={onChoose}
    >
      <Check
        aria-hidden="true"
        className={`mt-0.5 size-3.5 shrink-0 ${checked ? '' : 'invisible'}`}
      />
      <span className="flex min-w-0 flex-col">
        <span>{title}</span>
        <span className="text-xs text-text-muted">{description}</span>
      </span>
    </Button>
  )
}

/**
 * Marks the selected Lineup as the default, or takes the mark away. With no project open there is
 * one default, the person's own, so it is one button. With a project open, a menu offers the
 * person's own default and the project's, which wins inside that project.
 */
export function DefaultLineupControl({
  lineup,
  defaults,
}: {
  readonly lineup: Lineup
  readonly defaults: DefaultLineups
}) {
  const [open, setOpen] = useState(false)
  const isOwn = defaults.ownId === lineup.id
  const isProject = defaults.projectId === lineup.id
  // Only a Lineup the person has of their own can be their default; a project's cannot.
  const canBeOwn = defaults.ownLineupIds.has(lineup.id)
  // And only one saved in the project can be the project's: its file is shared with the team.
  const canBeProject = defaults.projectLineupIds.has(lineup.id)
  const toggleOwn = () => defaults.choose('own', isOwn ? null : lineup.id)

  if (defaults.projectPath === null) {
    return (
      <Button
        variant="ghost"
        aria-pressed={isOwn}
        leftIcon={<Star className={`size-3.5 ${isOwn ? 'fill-current' : ''}`} />}
        onClick={() => void toggleOwn()}
      >
        {isOwn ? 'Default' : 'Make default'}
      </Button>
    )
  }
  const marked = isOwn || isProject
  return (
    <Popover
      open={open}
      onOpenChange={setOpen}
      placement="bottom-end"
      role="menu"
      ariaLabel="Default lineup"
      className="w-72 p-1.5"
      trigger={({ toggle }) => (
        <Button
          variant="ghost"
          leftIcon={<Star className={`size-3.5 ${marked ? 'fill-current' : ''}`} />}
          rightIcon={<ChevronDown className="size-3" />}
          onClick={toggle}
        >
          {marked ? 'Default' : 'Make default'}
        </Button>
      )}
    >
      <MenuChoice
        checked={isOwn}
        disabled={!canBeOwn && !isOwn}
        title="My default"
        description={
          canBeOwn
            ? 'Used in every project without its own default.'
            : 'This lineup is saved in this project only.'
        }
        onChoose={() => {
          setOpen(false)
          void toggleOwn()
        }}
      />
      <MenuChoice
        checked={isProject}
        disabled={!canBeProject && !isProject}
        title={`Default for ${projectName(defaults.projectPath)}`}
        description={
          canBeProject
            ? "Saved in the project's .openwaggle/waggle.json. It wins in this project."
            : 'Only a lineup saved in this project can be its default.'
        }
        onChoose={() => {
          setOpen(false)
          void defaults.choose('project', isProject ? null : lineup.id)
        }}
      />
    </Popover>
  )
}
