import { RefreshCw } from 'lucide-react'
import type { KeyboardEvent } from 'react'
import type { ExtensionInstallNotice } from '@/features/settings/hooks/useExtensionInstallActions'
import { REFRESH_ICON_SPIN_CLASS, useRefreshFeedback } from '@/shared/hooks/useRefreshFeedback'
import { cn } from '@/shared/lib/cn'
import { Button } from '@/shared/ui/Button'

type ExtensionsTab = 'installed' | 'browse'

const TAB_KEYS: ReadonlySet<string> = new Set(['ArrowLeft', 'ArrowRight', 'Home', 'End'])

/**
 * The WAI-ARIA tabs keys, as the terminal's tab strip has them: Left and Right move to the
 * previous and next tab, wrapping, Home and End to the first and last, and each selects its tab.
 */
function moveBetweenTabs(event: KeyboardEvent<HTMLButtonElement>) {
  if (!TAB_KEYS.has(event.key)) return
  event.preventDefault()
  const tablist = event.currentTarget.closest('[role="tablist"]')
  const tabs = [...(tablist?.querySelectorAll<HTMLButtonElement>('[role="tab"]') ?? [])]
  const current = tabs.indexOf(event.currentTarget)
  const step = event.key === 'ArrowRight' ? 1 : -1
  const next =
    event.key === 'Home'
      ? 0
      : event.key === 'End'
        ? tabs.length - 1
        : (current + step + tabs.length) % tabs.length
  tabs[next]?.focus()
  tabs[next]?.click()
}

/** Installed (N) and Browse, with a way to look for extensions again. */
export function ExtensionsTabs({
  selected,
  installedCount,
  onSelect,
  loading,
  onRefresh,
}: {
  readonly selected: ExtensionsTab
  readonly installedCount: number
  readonly onSelect: (tab: ExtensionsTab) => void
  readonly loading: boolean
  readonly onRefresh: () => void
}) {
  const tabs = [
    { id: 'installed', label: `Installed (${installedCount})` },
    { id: 'browse', label: 'Browse' },
  ] as const
  const { spinning, trigger } = useRefreshFeedback(loading)
  return (
    <div className="flex items-end justify-between border-b border-border">
      <div role="tablist" aria-label="Extensions" className="flex gap-5">
        {tabs.map((tab) => (
          <Button
            key={tab.id}
            variant="unstyled"
            role="tab"
            aria-selected={selected === tab.id}
            tabIndex={selected === tab.id ? 0 : -1}
            onClick={() => onSelect(tab.id)}
            onKeyDown={moveBetweenTabs}
            className={cn(
              '-mb-px border-b-2 py-2 text-sm',
              selected === tab.id
                ? 'border-accent text-text-primary'
                : 'border-transparent text-text-tertiary hover:text-text-secondary',
            )}
          >
            {tab.label}
          </Button>
        ))}
      </div>
      {selected === 'installed' ? (
        <Button
          size="xs"
          variant="ghost"
          className="mb-1"
          disabled={loading}
          aria-busy={loading}
          onClick={() => {
            trigger()
            onRefresh()
          }}
          leftIcon={
            <RefreshCw
              className={cn('size-3', spinning && REFRESH_ICON_SPIN_CLASS)}
              aria-hidden="true"
            />
          }
        >
          Refresh
        </Button>
      ) : null}
    </div>
  )
}

export function ExtensionsErrorAlert({ message }: { readonly message: string | null }) {
  if (!message) {
    return null
  }

  return (
    <p
      role="alert"
      className="rounded-lg border border-error/25 bg-error/6 px-3 py-2 text-sm text-error-text"
    >
      {message}
    </p>
  )
}

/** What the last install, update or removal did. */
export function ExtensionsNotice({ notice }: { readonly notice: ExtensionInstallNotice | null }) {
  if (notice === null) return null
  if (notice.tone === 'error') return <ExtensionsErrorAlert message={notice.text} />
  return (
    <p
      role="status"
      className="rounded-lg border border-success/25 bg-success/6 px-3 py-2 text-sm text-success"
    >
      {notice.text}
    </p>
  )
}
