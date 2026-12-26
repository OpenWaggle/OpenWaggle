import { Check } from 'lucide-react'
import { cn } from '@/shared/lib/cn'
import { Button } from '@/shared/ui/Button'

/** One choice of the page's menus (hosts, a filter's values): the current one is checked. */
export function MenuRadioItem({
  label,
  title,
  checked,
  onSelect,
}: {
  readonly label: string
  /** The whole value when the label is cut short. */
  readonly title?: string
  readonly checked: boolean
  readonly onSelect: () => void
}) {
  return (
    <Button
      variant="row"
      size="xs"
      radius="none"
      role="menuitemradio"
      aria-checked={checked}
      title={title}
      onClick={onSelect}
      className={cn('min-h-7 gap-2 px-3 text-xs', checked && 'text-accent')}
    >
      <span className="min-w-0 flex-1 truncate">{label}</span>
      {checked ? <Check aria-hidden="true" className="size-3 shrink-0" /> : null}
    </Button>
  )
}
