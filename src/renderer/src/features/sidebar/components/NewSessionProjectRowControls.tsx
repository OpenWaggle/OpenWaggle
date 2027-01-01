import { AlertTriangle, Bell, BellOff, Edit3, FolderOpen, Star, StarOff } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { useProjectNotificationMute } from '@/features/desktop-notifications'
import { cn } from '@/shared/lib/cn'
import { Button } from '@/shared/ui/Button'
import { TextInput } from '@/shared/ui/TextInput'
import type { NewSessionProjectOption } from '../lib/new-session-projects'

export function InlineProjectRename({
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

/**
 * Stars or unstars the project (CONTEXT.md, "Favorite project"). A favorite always shows its
 * filled star, so the Favorites group explains itself; on any other project the star appears
 * while the row is hovered or highlighted.
 */
export function FavoriteProjectButton({
  option,
  highlighted,
  onToggle,
}: {
  readonly option: NewSessionProjectOption
  readonly highlighted: boolean
  readonly onToggle: () => void
}) {
  return (
    <Button
      variant="ghost"
      size="icon-sm"
      type="button"
      aria-label={
        option.isFavorite
          ? `Remove ${option.label} from favorites`
          : `Add ${option.label} to favorites`
      }
      aria-pressed={option.isFavorite}
      data-qa="new-session-project-favorite"
      onClick={onToggle}
      className={cn(
        'shrink-0',
        option.isFavorite
          ? 'text-accent hover:text-accent'
          : 'text-text-tertiary hover:text-text-primary',
        !option.isFavorite &&
          !highlighted &&
          'opacity-0 group-hover/project-row:opacity-100 focus-visible:opacity-100',
      )}
    >
      <Star aria-hidden="true" className={cn('size-3.5', option.isFavorite && 'fill-current')} />
    </Button>
  )
}

export function InlineProjectActionBar({
  option,
  onToggleFavorite,
  onStartRename,
  onOpenInFinder,
  onRemove,
  onCloseMenu,
}: {
  readonly option: NewSessionProjectOption
  readonly onToggleFavorite: () => void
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
          onToggleFavorite()
          onCloseMenu()
        }}
        className="gap-1.5 text-text-secondary"
      >
        {option.isFavorite ? (
          <StarOff aria-hidden="true" className="size-3 shrink-0" />
        ) : (
          <Star aria-hidden="true" className="size-3 shrink-0" />
        )}
        <span>{option.isFavorite ? 'Remove from favorites' : 'Add to favorites'}</span>
      </Button>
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
