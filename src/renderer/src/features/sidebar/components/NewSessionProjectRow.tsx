import {
  AlertTriangle,
  Bell,
  BellOff,
  Edit3,
  Folder,
  FolderOpen,
  MoreHorizontal,
} from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { useProjectNotificationMute } from '@/features/desktop-notifications'
import { cn } from '@/shared/lib/cn'
import { Button } from '@/shared/ui/Button'
import { TextInput } from '@/shared/ui/TextInput'
import type { NewSessionProjectOption } from '../lib/new-session-projects'

export interface NewSessionProjectRowActions {
  readonly onSelect: (path: string) => void
  readonly onOpenInFinder: (path: string) => void
  readonly onRename: (path: string, name: string) => void
  readonly onRemove: (path: string) => void
}

interface NewSessionProjectRowProps {
  readonly option: NewSessionProjectOption
  readonly hasMoreSessions: boolean
  readonly selection: {
    readonly optionId: string
    readonly highlighted: boolean
    readonly onHighlight: () => void
  }
  readonly menu: {
    readonly open: boolean
    readonly onToggle: () => void
    readonly onClose: () => void
    readonly onEscapeClose: () => void
  }
  readonly actions: NewSessionProjectRowActions
}

function ProjectStatusBadge({
  option,
  hasMoreSessions,
}: {
  readonly option: NewSessionProjectOption
  readonly hasMoreSessions: boolean
}) {
  const badge =
    option.activeCount > 0
      ? { label: `${option.activeCount} active`, tone: 'text-text-secondary' }
      : option.pinnedCount > 0
        ? { label: `${option.pinnedCount} pinned`, tone: 'text-text-muted' }
        : hasMoreSessions
          ? null
          : { label: '0 sessions', tone: 'text-text-muted' }
  if (badge === null) return null
  return (
    <span className={cn('rounded bg-bg-tertiary px-1.5 py-0.5 text-xs leading-none', badge.tone)}>
      {badge.label}
    </span>
  )
}

function InlineProjectRename({
  initialName,
  onSave,
  onCancel,
}: {
  readonly initialName: string
  readonly onSave: (nextName: string) => void
  readonly onCancel: () => void
}) {
  const [value, setValue] = useState(initialName)
  const inputRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    inputRef.current?.focus()
    inputRef.current?.select()
  }, [])

  function commit() {
    const trimmed = value.trim()
    if (trimmed && trimmed !== initialName) onSave(trimmed)
    else onCancel()
  }

  return (
    <div className="flex items-center gap-1.5 px-2.5 pt-1 pb-2">
      <TextInput
        ref={inputRef}
        aria-label="Project name"
        inputSize="sm"
        value={value}
        onChange={(event) => setValue(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === 'Enter') {
            event.preventDefault()
            event.stopPropagation()
            commit()
          }
          if (event.key === 'Escape') {
            event.preventDefault()
            event.stopPropagation()
            onCancel()
          }
        }}
        className="min-w-0 flex-1 bg-bg text-xs"
      />
      <Button variant="primary" size="xs" type="button" onClick={commit}>
        Save
      </Button>
      <Button variant="ghost" size="xs" type="button" onClick={onCancel}>
        Cancel
      </Button>
    </div>
  )
}

function InlineProjectActionBar({
  option,
  onStartRename,
  onOpenInFinder,
  onRemove,
  onCloseMenu,
}: {
  readonly option: NewSessionProjectOption
  readonly onStartRename: () => void
  readonly onOpenInFinder: () => void
  readonly onRemove: () => void
  readonly onCloseMenu: () => void
}) {
  const notificationMute = useProjectNotificationMute(option.path)
  return (
    <div
      data-qa="new-session-project-actions"
      className="flex flex-wrap items-center gap-1 border-t border-border px-2.5 py-1.5"
    >
      <Button
        variant="ghost"
        size="xs"
        type="button"
        onClick={() => {
          onCloseMenu()
          onOpenInFinder()
        }}
        className="gap-1.5 text-text-secondary"
      >
        <FolderOpen aria-hidden="true" className="size-3 shrink-0" />
        <span>Open in Finder</span>
      </Button>
      <Button
        variant="ghost"
        size="xs"
        type="button"
        onClick={onStartRename}
        className="gap-1.5 text-text-secondary"
      >
        <Edit3 aria-hidden="true" className="size-3 shrink-0" />
        <span>Rename</span>
      </Button>
      <Button
        variant="ghost"
        size="xs"
        type="button"
        onClick={() => {
          notificationMute.toggle()
          onCloseMenu()
        }}
        className="gap-1.5 text-text-secondary"
      >
        {notificationMute.muted ? (
          <Bell aria-hidden="true" className="size-3 shrink-0" />
        ) : (
          <BellOff aria-hidden="true" className="size-3 shrink-0" />
        )}
        <span>{notificationMute.muted ? 'Unmute' : 'Mute'}</span>
      </Button>
      <Button
        variant="ghost"
        size="xs"
        type="button"
        onClick={() => {
          onCloseMenu()
          onRemove()
        }}
        className="gap-1.5 text-error-text hover:text-error-text"
      >
        <AlertTriangle aria-hidden="true" className="size-3 shrink-0" />
        <span>Remove…</span>
      </Button>
    </div>
  )
}

/**
 * One project entry in the New Session picker. Clicking the row starts a draft in that project;
 * its trailing `...` button opens an inline action strip so hidden (0-session) projects stay
 * manageable without leaving the picker.
 */
export function NewSessionProjectRow({
  option,
  hasMoreSessions,
  selection,
  menu,
  actions,
}: NewSessionProjectRowProps) {
  const [renaming, setRenaming] = useState(false)
  const notificationMute = useProjectNotificationMute(option.path)
  const showDrawer = menu.open || renaming

  return (
    <div
      role="group"
      aria-label={option.label}
      data-qa="new-session-project-option"
      data-project-path={option.path}
      onMouseEnter={selection.onHighlight}
      onKeyDown={(event) => {
        if (event.key !== 'Escape' || !menu.open || renaming) return
        event.preventDefault()
        event.stopPropagation()
        menu.onEscapeClose()
      }}
      className={cn(
        'rounded-lg transition-colors',
        selection.highlighted ? 'bg-bg-hover' : 'hover:bg-bg-hover',
        showDrawer && 'border border-border-light bg-bg-tertiary/60',
      )}
    >
      <div className="flex items-center gap-1 pr-1.5">
        <Button
          id={selection.optionId}
          role="option"
          aria-selected={selection.highlighted}
          variant="unstyled"
          type="button"
          onClick={() => actions.onSelect(option.path)}
          className="flex min-w-0 flex-1 items-center gap-2.5 px-2.5 py-2 text-left"
        >
          <Folder
            aria-hidden="true"
            className={cn(
              'size-4 shrink-0',
              option.activeCount > 0 ? 'text-text-secondary' : 'text-text-muted',
            )}
          />
          <span className="flex min-w-0 flex-1 flex-col">
            <span className="flex min-w-0 items-center gap-1.5">
              <span className="truncate font-medium text-sm text-text-primary">{option.label}</span>
              {option.isCurrent ? (
                <span className="rounded border border-border-light bg-bg-tertiary px-1.5 py-0.5 text-xs text-text-secondary leading-none">
                  Current
                </span>
              ) : null}
              <ProjectStatusBadge option={option} hasMoreSessions={hasMoreSessions} />
            </span>
            <span className="truncate text-xs text-text-muted">
              {option.path}
              {notificationMute.muted ? ' · Muted' : ''}
            </span>
          </span>
        </Button>
        <Button
          variant="ghost"
          size="icon-sm"
          type="button"
          aria-label={`Project actions for ${option.label}`}
          aria-expanded={showDrawer}
          onClick={() => {
            if (renaming) {
              setRenaming(false)
              menu.onClose()
              return
            }
            menu.onToggle()
          }}
          className="shrink-0 text-text-tertiary hover:text-text-primary"
        >
          <MoreHorizontal aria-hidden="true" className="size-3.5" />
        </Button>
      </div>
      {renaming ? (
        <InlineProjectRename
          initialName={option.label}
          onSave={(nextName) => {
            actions.onRename(option.path, nextName)
            setRenaming(false)
            menu.onClose()
          }}
          onCancel={() => {
            setRenaming(false)
            menu.onEscapeClose()
          }}
        />
      ) : menu.open ? (
        <InlineProjectActionBar
          option={option}
          onStartRename={() => setRenaming(true)}
          onOpenInFinder={() => actions.onOpenInFinder(option.path)}
          onRemove={() => actions.onRemove(option.path)}
          onCloseMenu={menu.onClose}
        />
      ) : null}
    </div>
  )
}
