import type { ExtensionDirectoryEntry } from '@shared/extensions-directory/contract'
import type { ExtensionPackageSummary } from '@shared/types/extensions'
import { ChevronDown, ChevronRight, Trash2 } from 'lucide-react'
import type { ReactNode } from 'react'
import { Button } from '@/shared/ui/Button'
import { ToggleSwitch } from '@/shared/ui/ToggleSwitch'
import { ExtensionCategoryIcon, ExtensionLabelTag, RepositoryLink } from './ExtensionBadges'
import { availableUpdate, packageCategory, sourceLabel, useSummary } from './extensions-page-model'
import { packageTitle } from '../extension-package-card-model'

export interface InstalledRowActions {
  readonly onToggleDetails: () => void
  readonly onSetEnabled: (enabled: boolean) => void
  readonly onUpdate: () => void
  readonly onRemove: () => void
}

/**
 * One installed extension (issue #671): its tile, name, label and newer version on the first
 * line; version, source, what it can use and its repository on the second; Update, Remove and its
 * on/off switch at the end. The name opens its details below the row.
 */
export function InstalledExtensionRow({
  extensionPackage,
  entry,
  expanded,
  busy,
  actions,
  children,
}: {
  readonly extensionPackage: ExtensionPackageSummary
  readonly entry: ExtensionDirectoryEntry | null
  readonly expanded: boolean
  readonly busy: { readonly updating: boolean; readonly removing: boolean; readonly any: boolean }
  readonly actions: InstalledRowActions
  readonly children: ReactNode
}) {
  const title = packageTitle(extensionPackage)
  const update = availableUpdate(extensionPackage, entry)
  const version = extensionPackage.manifest?.version
  const Chevron = expanded ? ChevronDown : ChevronRight
  return (
    <li className="border-t border-border first:border-t-0">
      <div className="relative flex items-center gap-3 px-3 py-2.5">
        <ExtensionCategoryIcon category={packageCategory(extensionPackage)} />
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <Button
              variant="unstyled"
              aria-expanded={expanded}
              aria-label={`${expanded ? 'Hide' : 'Show'} details of ${title}`}
              onClick={actions.onToggleDetails}
              className="inline-flex items-center gap-1 text-sm font-medium text-text-primary after:absolute after:inset-0"
            >
              <Chevron className="size-3.5 text-text-tertiary" aria-hidden="true" />
              {title}
            </Button>
            <ExtensionLabelTag label={entry?.label ?? null} />
            {update === null ? null : (
              <span className="rounded bg-success/10 px-1.5 py-0.5 text-xs text-success">
                Update to {update}
              </span>
            )}
            {extensionPackage.lifecycle.running ? null : (
              <span className="rounded bg-bg-tertiary px-1.5 py-0.5 text-xs text-text-tertiary">
                {extensionPackage.lifecycle.enabled ? 'Not running' : 'Off'}
              </span>
            )}
          </div>
          <div className="mt-0.5 flex min-w-0 flex-wrap items-center gap-x-1.5 text-xs text-text-tertiary">
            <span>{version === undefined ? 'Unknown version' : `v${version}`}</span>
            <span aria-hidden="true">·</span>
            <span>{sourceLabel(extensionPackage)}</span>
            <span aria-hidden="true">·</span>
            <span className="truncate">{useSummary(extensionPackage)}</span>
            {extensionPackage.repository === null ? null : <span aria-hidden="true">·</span>}
            <RepositoryLink repository={extensionPackage.repository} title={title} />
          </div>
        </div>
        {update === null ? null : (
          <Button
            size="xs"
            className="relative z-10"
            disabled={busy.any}
            onClick={actions.onUpdate}
            aria-label={`Update ${title} to ${update}`}
          >
            {busy.updating ? 'Updating…' : 'Update'}
          </Button>
        )}
        <Button
          size="icon-md"
          className="relative z-10"
          disabled={busy.any}
          onClick={actions.onRemove}
          aria-label={`Remove ${title}`}
          title={busy.removing ? 'Removing…' : 'Remove'}
        >
          <Trash2 className="size-3.5" aria-hidden="true" />
        </Button>
        <ToggleSwitch
          className="relative z-10"
          size="compact"
          checked={extensionPackage.lifecycle.enabled}
          disabled={busy.any}
          // Toggling disables the row until it is saved; the switch keeps focus meanwhile.
          focusableWhenDisabled
          label={`${title} on`}
          onCheckedChange={actions.onSetEnabled}
        />
      </div>
      {expanded ? children : null}
    </li>
  )
}
