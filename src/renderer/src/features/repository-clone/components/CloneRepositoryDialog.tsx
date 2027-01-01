import { FolderGit2, FolderOpen, Globe, Link } from 'lucide-react'
import { useId } from 'react'
import { cn } from '@/shared/lib/cn'
import { Button } from '@/shared/ui/Button'
import { ModalDialog } from '@/shared/ui/ModalDialog'
import { useCloneRepositoryDialog } from '../hooks/use-clone-repository-dialog'
import type { CloneRepositoryTab } from '../model/clone-source'
import { CloneDestinationSection } from './CloneDestinationSection'
import { CloneRepositoryHostTab } from './CloneRepositoryHostTab'
import { CloneRepositoryUrlTab } from './CloneRepositoryUrlTab'

interface CloneRepositoryDialogProps {
  readonly onClose: () => void
}

const ACCENT_BUTTON =
  'inline-flex h-8 items-center justify-center gap-1.5 rounded-md border border-transparent bg-accent-fill px-3 text-xs font-medium text-on-accent hover:brightness-110 disabled:cursor-default disabled:opacity-50'

function TabButton({
  active,
  id,
  panelId,
  label,
  icon,
  onSelect,
  onKeyDown,
}: {
  readonly active: boolean
  readonly id: string
  readonly panelId: string
  readonly label: string
  readonly icon: React.ReactNode
  readonly onSelect: () => void
  readonly onKeyDown: (event: React.KeyboardEvent) => void
}) {
  return (
    <Button
      variant="unstyled"
      type="button"
      role="tab"
      id={id}
      aria-selected={active}
      aria-controls={panelId}
      tabIndex={active ? 0 : -1}
      onClick={onSelect}
      onKeyDown={onKeyDown}
      className={cn(
        'inline-flex flex-1 items-center justify-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition-colors',
        active
          ? 'bg-bg text-text-primary shadow-xs'
          : 'text-text-secondary hover:text-text-primary',
      )}
    >
      {icon}
      <span>{label}</span>
    </Button>
  )
}

function ExistingProjectCallout({
  projectPath,
  error,
}: {
  readonly projectPath: string
  readonly error: string | null
}) {
  return (
    <>
      <div
        data-qa="clone-existing-project-callout"
        className="flex items-start gap-2.5 rounded-md border border-border bg-bg-tertiary px-3 py-2.5 text-xs text-text-secondary"
      >
        <FolderOpen className="mt-0.5 size-4 shrink-0 text-text-secondary" aria-hidden="true" />
        <div className="min-w-0 flex-1 space-y-1">
          <p className="font-medium text-text-primary">Already added as a project</p>
          <p className="break-all font-mono text-xs text-text-tertiary">{projectPath}</p>
          <p>Open the existing project instead of cloning a duplicate copy.</p>
        </div>
      </div>
      {error !== null ? (
        <div
          role="alert"
          className="rounded-md border border-error/40 bg-bg-tertiary px-3 py-2 text-xs text-error-text"
        >
          {error}
        </div>
      ) : null}
    </>
  )
}

function DialogFooterActions({
  hasExistingProject,
  primaryLabel,
  canClone,
  onClose,
  onOpenExisting,
  onSubmitClone,
}: {
  readonly hasExistingProject: boolean
  readonly primaryLabel: string
  readonly canClone: boolean
  readonly onClose: () => void
  readonly onOpenExisting: () => void
  readonly onSubmitClone: () => void
}) {
  return (
    <div className="flex items-center justify-end gap-2 pt-1">
      <Button variant="secondary" size="sm" type="button" onClick={onClose}>
        Cancel
      </Button>
      <Button
        variant="unstyled"
        type="button"
        className={ACCENT_BUTTON}
        disabled={hasExistingProject ? false : !canClone}
        onClick={hasExistingProject ? onOpenExisting : onSubmitClone}
      >
        {primaryLabel}
      </Button>
    </div>
  )
}

function SourceTabs({
  tab,
  hostTabId,
  urlTabId,
  panelId,
  onSelect,
}: {
  readonly tab: CloneRepositoryTab
  readonly hostTabId: string
  readonly urlTabId: string
  readonly panelId: string
  readonly onSelect: (tab: CloneRepositoryTab) => void
}) {
  function handleKeyDown(event: React.KeyboardEvent) {
    if (event.key !== 'ArrowRight' && event.key !== 'ArrowLeft') return
    event.preventDefault()
    onSelect(tab === 'host' ? 'url' : 'host')
  }

  return (
    <div
      role="tablist"
      aria-label="Clone source"
      className="flex items-center gap-1 rounded-lg border border-border bg-bg-tertiary p-1"
    >
      <TabButton
        active={tab === 'host'}
        id={hostTabId}
        panelId={panelId}
        label="From host"
        icon={<Globe className="size-3.5" aria-hidden="true" />}
        onSelect={() => onSelect('host')}
        onKeyDown={handleKeyDown}
      />
      <TabButton
        active={tab === 'url'}
        id={urlTabId}
        panelId={panelId}
        label="From URL"
        icon={<Link className="size-3.5" aria-hidden="true" />}
        onSelect={() => onSelect('url')}
        onKeyDown={handleKeyDown}
      />
    </div>
  )
}

function resolvePrimaryLabel(state: ReturnType<typeof useCloneRepositoryDialog>) {
  if (state.existingProjectPath !== null) return 'Open existing project'
  if (state.destinationInspection?.status === 'existing-clone') return 'Add existing clone'
  return state.submitting ? 'Starting clone…' : 'Clone repository'
}

/**
 * Lazy-loaded modal dialog for cloning a repository from a connected host picker or a pasted
 * HTTPS/SSH Git URL in the background (#702 story 67).
 */
export function CloneRepositoryDialog({ onClose }: CloneRepositoryDialogProps) {
  const headingId = useId()
  const hostTabId = useId()
  const urlTabId = useId()
  const panelId = useId()
  const state = useCloneRepositoryDialog(onClose)

  return (
    <ModalDialog labelledBy={headingId} onClose={onClose} className="max-w-xl p-5">
      <div data-qa="clone-repository-dialog" className="space-y-4">
        <div className="space-y-1">
          <h2
            id={headingId}
            className="flex items-center gap-2 text-sm font-semibold text-text-primary"
          >
            <FolderGit2 className="size-4 text-text-secondary" aria-hidden="true" />
            <span>Clone a repository</span>
          </h2>
          <p className="text-xs text-text-secondary">
            Pick a repository from a connected host or paste an HTTPS or SSH URL. Cloning runs in
            the background so you can keep working.
          </p>
        </div>

        <SourceTabs
          tab={state.tab}
          hostTabId={hostTabId}
          urlTabId={urlTabId}
          panelId={panelId}
          onSelect={state.selectTab}
        />

        <div
          id={panelId}
          role="tabpanel"
          aria-labelledby={state.tab === 'host' ? hostTabId : urlTabId}
          className="space-y-4"
        >
          {state.tab === 'host' ? (
            <CloneRepositoryHostTab
              model={{
                hostsLoaded: state.hostsState.loaded,
                hosts: state.hostsState.hosts,
                hostsError: state.hostsState.error,
                activeHost: state.activeHost,
                searchQuery: state.searchQuery,
                repositoriesResult: state.repositoriesResult,
                loadingRepositories: state.loadingRepositories,
                selectedRepo: state.selectedRepo,
              }}
              actions={{
                onSelectHost: state.selectHost,
                onSearchChange: state.setSearchQuery,
                onSelectRepo: state.selectRepository,
                onOpenSettings: state.openSourceControlSettings,
                onSwitchToUrl: () => state.selectTab('url'),
              }}
            />
          ) : (
            <CloneRepositoryUrlTab
              urlInput={state.urlInput}
              inspection={state.urlInspection}
              inspecting={state.inspectingUrl}
              disabled={state.submitting}
              onUrlChange={state.updateUrl}
            />
          )}

          {state.existingProjectPath !== null ? (
            <ExistingProjectCallout
              projectPath={state.existingProjectPath}
              error={state.submitError}
            />
          ) : state.targetSelected ? (
            <CloneDestinationSection
              destination={{
                parentDirectory: state.parentDirectory,
                folderName: state.folderName,
                folderPlaceholder: state.folderPlaceholder,
                fullPathPreview: state.fullPathPreview,
                repositoryLabel: state.repositoryLabel,
                inspection: state.destinationInspection,
                inspecting: state.inspectingDestination,
                disabled: state.submitting,
                error: state.submitError,
              }}
              handlers={{
                onParentDirectoryChange: state.updateParentDirectory,
                onFolderNameChange: state.updateFolderName,
                onChooseParentDirectory: () => void state.chooseParentDirectory(),
              }}
            />
          ) : null}
        </div>

        <DialogFooterActions
          hasExistingProject={state.existingProjectPath !== null}
          primaryLabel={resolvePrimaryLabel(state)}
          canClone={state.canClone}
          onClose={onClose}
          onOpenExisting={state.openExistingProject}
          onSubmitClone={state.submitClone}
        />
      </div>
    </ModalDialog>
  )
}
