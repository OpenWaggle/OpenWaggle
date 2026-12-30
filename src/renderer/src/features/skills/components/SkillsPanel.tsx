import type { SkillCatalogResult, SkillDiscoveryItem } from '@shared/types/standards'
import { RefreshCw, Sparkles } from 'lucide-react'
import { SettingsSectionContainer, useResourceProject } from '@/features/settings'
import { useSkills } from '@/features/skills/hooks/useSkills'
import { REFRESH_ICON_SPIN_CLASS, useRefreshFeedback } from '@/shared/hooks/useRefreshFeedback'
import { cn } from '@/shared/lib/cn'
import { formatDisplayPath } from '@/shared/lib/display-path'
import { Button } from '@/shared/ui/Button'
import { ProjectPicker } from '@/shared/ui/ProjectPicker'
import { Spinner } from '@/shared/ui/Spinner'
import { ToggleSwitch } from '@/shared/ui/ToggleSwitch'
import { SkillPreviewPane } from './SkillPreviewPane'
import { StatusBadge } from './SkillStatusBadge'
import { EmptySkillsState } from './SkillsPanelStates'

type StandardsStatus = ReturnType<typeof useSkills>['standardsStatus']

function SkillsPanelHeader({
  onRefresh,
  isRefreshing = false,
  project,
}: {
  readonly onRefresh: () => void
  readonly isRefreshing?: boolean
  readonly project: ReturnType<typeof useResourceProject>
}) {
  const { spinning, trigger } = useRefreshFeedback(isRefreshing)
  return (
    <div className="flex items-center justify-between border-b border-border px-5 py-3">
      <div>
        <h2 className="text-sm font-semibold text-text-primary">Skills</h2>
        <p className="text-xs text-text-tertiary">Discover and manage project skills.</p>
      </div>
      <div className="flex min-w-0 items-center gap-2">
        <ProjectPicker
          resourceName="Skills"
          projects={project.projects}
          selectedProject={project.projectPath}
          displayNames={project.displayNames}
          onSelect={project.setSelectedProject}
          onOpenFolder={() => void project.openFolder()}
          loadProjectsPage={project.loadProjectsPage}
        />
        <Button
          disabled={!project.projectPath}
          aria-busy={isRefreshing}
          variant="secondary"
          size="sm"
          leftIcon={
            <RefreshCw
              aria-hidden="true"
              className={cn('size-3.5', spinning && REFRESH_ICON_SPIN_CLASS)}
            />
          }
          onClick={() => {
            trigger()
            onRefresh()
          }}
        >
          Refresh
        </Button>
      </div>
    </div>
  )
}

function StandardsSection({
  projectPath,
  standardsStatus,
}: {
  readonly projectPath: string
  readonly standardsStatus: StandardsStatus
}) {
  return (
    <section className="border-b border-border px-4 py-3">
      <div className="flex items-center justify-between">
        <span className="text-xs font-medium text-text-secondary">AGENTS.md</span>
        <StatusBadge status={standardsStatus?.agents ?? 'missing'} />
      </div>
      <p className="mt-1 truncate text-xs text-text-tertiary">
        {formatDisplayPath(standardsStatus?.agentsPath || `${projectPath}/AGENTS.md`, [
          projectPath,
        ])}
      </p>
      {standardsStatus?.error && <p className="mt-1 text-xs text-error">{standardsStatus.error}</p>}
    </section>
  )
}

function SkillListItem({
  skill,
  selected,
  onSelect,
  onToggle,
}: {
  readonly skill: SkillDiscoveryItem
  readonly selected: boolean
  readonly onSelect: () => void
  readonly onToggle: (enabled: boolean) => void
}) {
  return (
    <div
      className={cn(
        'flex w-full items-start gap-2 rounded-md border px-2.5 py-2 transition-colors',
        selected
          ? 'border-accent/40 bg-bg-hover'
          : 'border-transparent hover:border-border hover:bg-bg-hover/70',
      )}
    >
      <Button
        variant="unstyled"
        type="button"
        onClick={onSelect}
        className="min-w-0 flex-1 text-left"
      >
        <span className="block truncate text-xs font-medium text-text-primary">{skill.name}</span>
        <p className="mt-1 text-xs text-text-tertiary">{skill.description || 'No description'}</p>
        <div className="mt-1.5 flex items-center gap-2 text-xs text-text-muted">
          <span>{skill.id}</span>
          {skill.hasScripts && (
            <span className="inline-flex items-center gap-1">
              <Sparkles className="size-3" />
              scripts
            </span>
          )}
          {skill.loadStatus === 'error' && <span className="text-error">invalid</span>}
        </div>
      </Button>
      <ToggleSwitch
        checked={skill.enabled}
        label={`${skill.enabled ? 'Disable' : 'Enable'} ${skill.name}`}
        size="compact"
        onCheckedChange={onToggle}
      />
    </div>
  )
}

function SkillsList({
  catalog,
  isLoading,
  selectedSkillId,
  selectSkill,
  toggleSkill,
}: {
  readonly catalog: SkillCatalogResult | null
  readonly isLoading: boolean
  readonly selectedSkillId: string | null
  readonly selectSkill: (skillId: string) => void
  readonly toggleSkill: (skillId: string, enabled: boolean) => Promise<void>
}) {
  if (isLoading) {
    return (
      <div className="flex items-center justify-center py-6 text-text-tertiary">
        <Spinner />
      </div>
    )
  }

  if ((catalog?.skills.length ?? 0) === 0) {
    return <EmptySkillsState />
  }

  return (
    <div className="space-y-1">
      {catalog?.skills.map((skill) => (
        <SkillListItem
          key={skill.id}
          skill={skill}
          selected={selectedSkillId === skill.id}
          onSelect={() => selectSkill(skill.id)}
          onToggle={(enabled) => void toggleSkill(skill.id, enabled)}
        />
      ))}
    </div>
  )
}

function SkillsSidebar({
  projectPath,
  standardsStatus,
  catalog,
  isLoading,
  selectedSkillId,
  selectSkill,
  toggleSkill,
}: {
  readonly projectPath: string
  readonly standardsStatus: StandardsStatus
  readonly catalog: SkillCatalogResult | null
  readonly isLoading: boolean
  readonly selectedSkillId: string | null
  readonly selectSkill: (skillId: string) => void
  readonly toggleSkill: (skillId: string, enabled: boolean) => Promise<void>
}) {
  return (
    <div className="flex w-75 shrink-0 min-h-0 flex-col border-r border-border">
      <StandardsSection projectPath={projectPath} standardsStatus={standardsStatus} />
      <section className="min-h-0 flex-1 overflow-y-auto p-2">
        <SkillsList
          catalog={catalog}
          isLoading={isLoading}
          selectedSkillId={selectedSkillId}
          selectSkill={selectSkill}
          toggleSkill={toggleSkill}
        />
      </section>
    </div>
  )
}

function SkillsPanelContent({
  projectPath,
  project,
}: {
  readonly projectPath: string
  readonly project: ReturnType<typeof useResourceProject>
}) {
  const {
    standardsStatus,
    catalog,
    selectedSkillId,
    previewMarkdown,
    isLoading,
    isRefreshing,
    isPreviewLoading,
    error,
    refresh,
    selectSkill,
    toggleSkill,
  } = useSkills(projectPath)
  const selectedSkill = catalog?.skills.find((skill) => skill.id === selectedSkillId) ?? null

  return (
    <SettingsSectionContainer layout="fill" className="overflow-hidden bg-bg">
      <SkillsPanelHeader
        project={project}
        isRefreshing={isRefreshing}
        onRefresh={() => void refresh()}
      />
      {project.folderError && (
        <p
          role="alert"
          className="border-b border-error/30 bg-error/10 px-5 py-2 text-xs text-error"
        >
          {project.folderError}
        </p>
      )}
      <div className="flex min-h-0 flex-1">
        <SkillsSidebar
          projectPath={projectPath}
          standardsStatus={standardsStatus}
          catalog={catalog}
          isLoading={isLoading}
          selectedSkillId={selectedSkillId}
          selectSkill={selectSkill}
          toggleSkill={toggleSkill}
        />
        <SkillPreviewPane
          error={error}
          selectedSkill={selectedSkill}
          isPreviewLoading={isPreviewLoading}
          previewMarkdown={previewMarkdown}
        />
      </div>
    </SettingsSectionContainer>
  )
}

export function SkillsPanel() {
  const project = useResourceProject()
  const { projectPath } = project

  if (!projectPath) {
    return (
      <SettingsSectionContainer layout="fill" className="bg-bg">
        <SkillsPanelHeader project={project} onRefresh={() => {}} />
        {project.folderError && (
          <p
            role="alert"
            className="border-b border-error/30 bg-error/10 px-5 py-2 text-xs text-error"
          >
            {project.folderError}
          </p>
        )}
        <div className="flex flex-1 items-center justify-center text-sm text-text-tertiary">
          Open a project folder to browse its skills.
        </div>
      </SettingsSectionContainer>
    )
  }

  return <SkillsPanelContent projectPath={projectPath} project={project} />
}
