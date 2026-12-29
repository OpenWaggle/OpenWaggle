import type { LucideIcon } from 'lucide-react'
import type { Ref } from 'react'
import type { ShortcutBinding } from '@shared/types/shortcuts'
import { formatShortcutBinding } from '@/shared/lib/shortcut-display'
import { Button } from '@/shared/ui/Button'

/** The keys a row or field advertises, in the platform's spelling. */
export function SidebarShortcutBadge({ shortcut }: { readonly shortcut: ShortcutBinding }) {
  return (
    <span
      data-qa="sidebar-kb"
      aria-hidden="true"
      className="ml-auto flex-none rounded border border-border-light bg-bg-tertiary px-1 py-0.5 font-mono text-xs text-text-muted leading-none"
    >
      {formatShortcutBinding(shortcut)}
    </span>
  )
}

/**
 * One of the sidebar's action rows (New session, New chat, Search): a labelled row with its
 * shortcut, because an icon alone says nothing until it is hovered (ADR 0093).
 */
export function SidebarActionRow({
  label,
  shortcut,
  icon: Icon,
  onClick,
  ref,
}: {
  readonly label: string
  /** The keys the action's command is bound to; none shows no keys. */
  readonly shortcut: ShortcutBinding | null
  readonly icon: LucideIcon
  readonly onClick: () => void
  readonly ref?: Ref<HTMLButtonElement>
}) {
  return (
    <Button
      {...(ref === undefined ? {} : { ref })}
      variant="row"
      size="none"
      radius="md"
      aria-label={label}
      data-qa="sidebar-primary-action"
      onClick={onClick}
      className="no-drag flex h-7.5 w-full gap-2 px-2 font-normal text-sm text-text-secondary"
    >
      <Icon className="size-3.5 shrink-0 text-text-tertiary" />
      <span className="min-w-0 truncate">{label}</span>
      {shortcut === null ? null : <SidebarShortcutBadge shortcut={shortcut} />}
    </Button>
  )
}
