import type {
  CloneHostRepositoryItem,
  CloneHostSummary,
  ListCloneHostRepositoriesResult,
} from '@shared/types/repository-clone'
import { getChangeRequestTerminology } from '@shared/utils/source-control-presentation'
import { Check, Globe, LoaderCircle, Lock, Search, Settings } from 'lucide-react'
import { cn } from '@/shared/lib/cn'
import { Button } from '@/shared/ui/Button'
import { TextInput } from '@/shared/ui/TextInput'

export interface CloneHostTabModel {
  readonly hostsLoaded: boolean
  readonly hosts: readonly CloneHostSummary[]
  readonly hostsError: string | null
  readonly activeHost: CloneHostSummary | null
  readonly searchQuery: string
  readonly repositoriesResult: ListCloneHostRepositoriesResult | null
  readonly loadingRepositories: boolean
  readonly selectedRepo: CloneHostRepositoryItem | null
}

export interface CloneHostTabActions {
  readonly onSelectHost: (host: CloneHostSummary) => void
  readonly onSearchChange: (value: string) => void
  readonly onSelectRepo: (repo: CloneHostRepositoryItem) => void
  readonly onOpenSettings: () => void
  readonly onSwitchToUrl: () => void
}

const MS_PER_MINUTE = 60_000
const MINUTES_PER_HOUR = 60
const HOURS_PER_DAY = 24
const DAYS_PER_MONTH = 30

function formatUpdatedRelative(iso: string | null) {
  if (iso === null) return null
  const parsed = Date.parse(iso)
  if (!Number.isFinite(parsed)) return null
  const diffMinutes = Math.max(0, Math.floor((Date.now() - parsed) / MS_PER_MINUTE))
  if (diffMinutes < 1) return 'just now'
  if (diffMinutes < MINUTES_PER_HOUR) return `${String(diffMinutes)}m ago`
  const diffHours = Math.floor(diffMinutes / MINUTES_PER_HOUR)
  if (diffHours < HOURS_PER_DAY) return `${String(diffHours)}h ago`
  const diffDays = Math.floor(diffHours / HOURS_PER_DAY)
  if (diffDays < DAYS_PER_MONTH) return `${String(diffDays)}d ago`
  return new Date(parsed).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })
}

function repoKey(repo: CloneHostRepositoryItem) {
  return `${repo.provider}:${repo.host}:${repo.fullName.toLowerCase()}`
}

function RepositoryRow({
  repo,
  selected,
  onSelect,
}: {
  readonly repo: CloneHostRepositoryItem
  readonly selected: boolean
  readonly onSelect: () => void
}) {
  const updated = formatUpdatedRelative(repo.updatedAt)
  return (
    <Button
      variant="unstyled"
      type="button"
      aria-pressed={selected}
      onClick={onSelect}
      className={cn(
        'flex w-full items-start justify-between gap-2.5 border-b border-border-light px-3 py-2 text-left transition-colors last:border-b-0',
        selected ? 'bg-bg-tertiary' : 'hover:bg-bg-hover',
      )}
    >
      <div className="min-w-0 flex-1 space-y-0.5">
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="truncate font-mono text-xs font-medium text-text-primary">
            {repo.fullName}
          </span>
          <span className="inline-flex items-center gap-1 rounded bg-bg-secondary px-1.5 py-0.5 text-xs text-text-tertiary">
            {repo.isPrivate ? (
              <Lock className="size-2.5" aria-hidden="true" />
            ) : (
              <Globe className="size-2.5" aria-hidden="true" />
            )}
            {repo.isPrivate ? 'Private' : 'Public'}
          </span>
          {repo.existingProjectPath !== null ? (
            <span className="inline-flex items-center gap-1 rounded bg-bg-secondary px-1.5 py-0.5 text-xs font-medium text-text-secondary">
              <Check className="size-2.5" aria-hidden="true" />
              Added
            </span>
          ) : null}
        </div>
        {repo.description !== null ? (
          <p className="truncate text-xs text-text-tertiary">{repo.description}</p>
        ) : null}
      </div>
      {updated !== null ? (
        <span className="shrink-0 text-xs text-text-muted tabular-nums">{updated}</span>
      ) : null}
    </Button>
  )
}

function NoConnectedHostsState({
  onOpenSettings,
  onSwitchToUrl,
}: {
  readonly onOpenSettings: () => void
  readonly onSwitchToUrl: () => void
}) {
  return (
    <div className="space-y-3 rounded-md border border-border bg-bg-tertiary px-4 py-4">
      <div className="space-y-1">
        <p className="text-xs font-medium text-text-primary">No connected source-control hosts</p>
        <p className="text-xs text-text-secondary">
          Connect GitHub, GitLab, or TanStack Source in Settings to browse your repositories, or
          paste any HTTPS or SSH Git URL directly.
        </p>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <Button
          variant="secondary"
          size="sm"
          type="button"
          leftIcon={<Settings className="size-3.5" aria-hidden="true" />}
          onClick={onOpenSettings}
        >
          Open Source control settings
        </Button>
        <Button variant="ghost" size="sm" type="button" onClick={onSwitchToUrl}>
          Clone from URL instead
        </Button>
      </div>
    </div>
  )
}

function HostSelectorBar({
  hosts,
  activeHost,
  onSelectHost,
}: {
  readonly hosts: readonly CloneHostSummary[]
  readonly activeHost: CloneHostSummary | null
  readonly onSelectHost: (host: CloneHostSummary) => void
}) {
  if (hosts.length === 1 && activeHost !== null) {
    return (
      <p className="text-xs text-text-secondary">
        {getChangeRequestTerminology(activeHost.provider).providerName} ·{' '}
        <span className="font-mono text-text-primary">{activeHost.host}</span>
      </p>
    )
  }
  return (
    <div
      className="flex flex-wrap items-center gap-1.5"
      role="group"
      aria-label="Source control host"
    >
      {hosts.map((host) => {
        const active =
          activeHost !== null &&
          activeHost.provider === host.provider &&
          activeHost.host === host.host
        return (
          <Button
            key={`${host.provider}:${host.host}`}
            variant="unstyled"
            type="button"
            aria-pressed={active}
            onClick={() => onSelectHost(host)}
            className={cn(
              'inline-flex h-7 items-center gap-1.5 rounded-md border px-2.5 text-xs transition-colors',
              active
                ? 'border-accent bg-bg-tertiary font-medium text-text-primary'
                : 'border-border bg-bg-secondary text-text-secondary hover:bg-bg-hover hover:text-text-primary',
            )}
          >
            <span>{getChangeRequestTerminology(host.provider).providerName}</span>
            <span className="font-mono text-xs text-text-tertiary">{host.host}</span>
          </Button>
        )
      })}
    </div>
  )
}

function RepositoryListBox({
  model,
  onSelectRepo,
}: {
  readonly model: CloneHostTabModel
  readonly onSelectRepo: (repo: CloneHostRepositoryItem) => void
}) {
  if (model.repositoriesResult !== null && !model.repositoriesResult.ok) {
    return (
      <div
        role="alert"
        className="rounded-md border border-error/40 bg-bg-tertiary px-3 py-2 text-xs text-error-text"
      >
        {model.repositoriesResult.message}
      </div>
    )
  }
  const repositories = model.repositoriesResult?.ok ? model.repositoriesResult.repositories : []
  const selectedKey = model.selectedRepo === null ? null : repoKey(model.selectedRepo)
  return (
    <div
      className="max-h-52 overflow-y-auto rounded-md border border-border bg-bg-secondary"
      data-qa="clone-host-repository-list"
    >
      {model.loadingRepositories ? (
        <div className="flex items-center gap-2 px-3 py-4 text-xs text-text-tertiary">
          <LoaderCircle className="size-3.5 animate-spin" aria-hidden="true" />
          Loading repositories…
        </div>
      ) : repositories.length === 0 ? (
        <p className="px-3 py-4 text-xs text-text-tertiary">
          {model.searchQuery.trim().length > 0
            ? 'No repositories match your search.'
            : 'No repositories found for this account.'}
        </p>
      ) : (
        repositories.map((repo) => (
          <RepositoryRow
            key={repoKey(repo)}
            repo={repo}
            selected={selectedKey === repoKey(repo)}
            onSelect={() => onSelectRepo(repo)}
          />
        ))
      )}
    </div>
  )
}

export function CloneRepositoryHostTab({
  model,
  actions,
}: {
  readonly model: CloneHostTabModel
  readonly actions: CloneHostTabActions
}) {
  if (!model.hostsLoaded) {
    return (
      <div className="flex items-center gap-2 py-6 text-xs text-text-tertiary">
        <LoaderCircle className="size-3.5 animate-spin" aria-hidden="true" />
        Loading connected hosts…
      </div>
    )
  }
  if (model.hostsError !== null) {
    return (
      <div
        role="alert"
        className="rounded-md border border-error/40 bg-bg-tertiary px-3 py-2.5 text-xs text-error-text"
      >
        {model.hostsError}
      </div>
    )
  }
  if (model.hosts.length === 0) {
    return (
      <NoConnectedHostsState
        onOpenSettings={actions.onOpenSettings}
        onSwitchToUrl={actions.onSwitchToUrl}
      />
    )
  }
  return (
    <div className="space-y-2.5">
      <HostSelectorBar
        hosts={model.hosts}
        activeHost={model.activeHost}
        onSelectHost={actions.onSelectHost}
      />
      <div className="relative">
        <Search
          className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-text-tertiary"
          aria-hidden="true"
        />
        <TextInput
          type="text"
          role="searchbox"
          inputSize="sm"
          aria-label="Search repositories"
          placeholder="Search repositories…"
          value={model.searchQuery}
          onChange={(event) => actions.onSearchChange(event.target.value)}
          className="pl-8"
        />
      </div>
      <RepositoryListBox model={model} onSelectRepo={actions.onSelectRepo} />
    </div>
  )
}
