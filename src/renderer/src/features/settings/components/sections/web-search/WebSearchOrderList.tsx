import { aheadOfLastResort, automaticOrder } from '@shared/types/web-search'
import type { WebSearchOrderEntry } from '@shared/types/web-search-settings'
import { ArrowDown, ArrowUp } from 'lucide-react'
import { Button } from '@/shared/ui/Button'
import { Checkbox } from '@/shared/ui/Checkbox'
import type { WebSearchSettingsModel } from './use-web-search-settings'
import { serviceName } from './WebSearchServiceList'

function moved(entries: readonly WebSearchOrderEntry[], index: number, step: -1 | 1) {
  const next = [...entries]
  const [entry] = next.splice(index, 1)
  if (entry) next.splice(index + step, 0, entry)
  return next
}

/**
 * Order for Automatic: every service usable now, checked when Automatic tries it. The whole list is
 * saved, so a service whose key is removed is still ahead of the no-key services the list ends
 * with when the key comes back.
 */
export function WebSearchOrderList({ model }: { readonly model: WebSearchSettingsModel }) {
  const { settings, keys } = model
  const entries = automaticOrder(settings, keys)
  const checked = entries.filter((entry) => entry.on).length

  function save(next: readonly WebSearchOrderEntry[]) {
    const shown = new Set(next.map((entry) => entry.service))
    // Services not usable now (a key removed) stay in the saved order, where a key joins it.
    const notShown = settings.order.filter((entry) => !shown.has(entry.service))
    model.update({ ...settings, order: aheadOfLastResort(next, notShown) })
  }

  /** Each checked service's place in the order Automatic tries them. */
  const positions = entries.map(
    (_entry, index) => entries.slice(0, index + 1).filter((other) => other.on).length,
  )
  return (
    <ol className="space-y-1.5">
      {entries.map((entry, index) => {
        const name = serviceName(settings, entry.service)
        const position = positions[index] ?? 0
        return (
          <li
            key={entry.service}
            className="flex items-center gap-2 rounded-md border border-border bg-bg-secondary px-3 py-1.5"
          >
            <Checkbox
              checked={entry.on}
              disabled={entry.on && checked === 1}
              labelClassName="flex-1 text-xs"
              label={
                <>
                  <span className="w-3 text-text-tertiary tabular-nums">
                    {entry.on ? String(position) : ''}
                  </span>
                  <span className="text-text-primary">{name}</span>
                </>
              }
              onChange={(event) =>
                save(
                  entries.map((other) =>
                    other.service === entry.service
                      ? { ...other, on: event.target.checked }
                      : other,
                  ),
                )
              }
            />
            <Button
              variant="ghost"
              size="icon-sm"
              aria-label={`Move ${name} up`}
              disabled={index === 0}
              onClick={() => save(moved(entries, index, -1))}
            >
              <ArrowUp aria-hidden="true" className="size-3.5" />
            </Button>
            <Button
              variant="ghost"
              size="icon-sm"
              aria-label={`Move ${name} down`}
              disabled={index === entries.length - 1}
              onClick={() => save(moved(entries, index, 1))}
            >
              <ArrowDown aria-hidden="true" className="size-3.5" />
            </Button>
          </li>
        )
      })}
    </ol>
  )
}
