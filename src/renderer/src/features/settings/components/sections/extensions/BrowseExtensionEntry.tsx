import {
  EXTENSION_CATEGORY_LABELS,
  type ExtensionDirectoryEntry,
} from '@shared/extensions-directory/contract'
import { extensionDirectorySourceLabel } from '@shared/extensions-directory/browse'
import { Check } from 'lucide-react'
import { Button } from '@/shared/ui/Button'
import {
  ExtensionCategoryIcon,
  ExtensionLabelTag,
  ExtensionPopularity,
  ReportExtensionLink,
  RepositoryLink,
} from './ExtensionBadges'

export interface BrowseEntryState {
  readonly installed: boolean
  readonly installing: boolean
  readonly disabled: boolean
}

function InstallButton({
  entry,
  state,
  onInstall,
}: {
  readonly entry: ExtensionDirectoryEntry
  readonly state: BrowseEntryState
  readonly onInstall: () => void
}) {
  if (state.installed) {
    return (
      <Button
        size="xs"
        disabled
        className="border-success/40 bg-success/10 text-success"
        aria-label={`${entry.name} is installed`}
        leftIcon={<Check className="size-3" aria-hidden="true" />}
      >
        Installed
      </Button>
    )
  }
  return (
    <Button
      size="xs"
      variant="primary"
      disabled={state.disabled}
      onClick={onInstall}
      aria-label={`Install ${entry.name}`}
    >
      {state.installing ? 'Installing…' : 'Install'}
    </Button>
  )
}

/** A listed extension as a row of Browse's list. */
export function BrowseExtensionRow({
  entry,
  state,
  onInstall,
}: {
  readonly entry: ExtensionDirectoryEntry
  readonly state: BrowseEntryState
  readonly onInstall: () => void
}) {
  return (
    <li className="flex items-center gap-3 border-t border-border px-3 py-2.5 first:border-t-0">
      <ExtensionCategoryIcon category={entry.category} />
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-sm font-medium text-text-primary">{entry.name}</span>
          <ExtensionLabelTag label={entry.label} />
        </div>
        {entry.description === null ? null : (
          <p className="mt-0.5 text-xs text-text-tertiary">{entry.description}</p>
        )}
        <div className="mt-1 flex min-w-0 flex-wrap items-center gap-x-1.5 text-xs text-text-tertiary">
          <ExtensionPopularity entry={entry} />
          <span aria-hidden="true">·</span>
          <span>{EXTENSION_CATEGORY_LABELS[entry.category]}</span>
          <span aria-hidden="true">·</span>
          <span>by {entry.author}</span>
          <span aria-hidden="true">·</span>
          <span>{extensionDirectorySourceLabel(entry.source)}</span>
          <span aria-hidden="true">·</span>
          <span>v{entry.version}</span>
          <span aria-hidden="true">·</span>
          <RepositoryLink repository={entry.repository} title={entry.name} />
          <span aria-hidden="true">·</span>
          <ReportExtensionLink entry={entry} />
        </div>
      </div>
      <InstallButton entry={entry} state={state} onInstall={onInstall} />
    </li>
  )
}

/** A listed extension as a card of Browse's grid. */
export function BrowseExtensionCard({
  entry,
  state,
  onInstall,
}: {
  readonly entry: ExtensionDirectoryEntry
  readonly state: BrowseEntryState
  readonly onInstall: () => void
}) {
  return (
    <li className="flex flex-col gap-2 rounded-lg border border-border bg-bg-secondary/30 p-3">
      <div className="flex items-center gap-2.5">
        <ExtensionCategoryIcon category={entry.category} />
        <div className="min-w-0">
          <div className="truncate text-sm font-medium text-text-primary">{entry.name}</div>
          <div className="truncate text-xs text-text-tertiary">by {entry.author}</div>
        </div>
      </div>
      <ExtensionPopularity entry={entry} />
      {entry.description === null ? null : (
        <p className="text-xs text-text-tertiary">{entry.description}</p>
      )}
      <div className="flex flex-wrap items-center gap-2">
        <ExtensionLabelTag label={entry.label} />
        <RepositoryLink repository={entry.repository} title={entry.name} />
        <ReportExtensionLink entry={entry} />
      </div>
      <div className="mt-auto flex items-center justify-between gap-2">
        <span className="text-xs text-text-tertiary">
          {EXTENSION_CATEGORY_LABELS[entry.category]} ·{' '}
          {extensionDirectorySourceLabel(entry.source)} · v{entry.version}
        </span>
        <InstallButton entry={entry} state={state} onInstall={onInstall} />
      </div>
    </li>
  )
}
