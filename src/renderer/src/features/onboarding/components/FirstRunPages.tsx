import { FolderOpen, Sparkles } from 'lucide-react'
import type { ReactNode } from 'react'
import { useState } from 'react'
import { cn } from '@/shared/lib/cn'
import { projectName } from '@/shared/lib/format'
import { api } from '@/shared/lib/ipc'
import { ipcFailureMessage } from '@/shared/lib/ipc-error-message'
import { Button } from '@/shared/ui/Button'
import { isSampleProjectPath } from '../lib/first-run-prompts'

function ProjectChoice({
  icon,
  title,
  description,
  selected,
  disabled = false,
  onChoose,
}: {
  readonly icon: ReactNode
  readonly title: string
  readonly description: ReactNode
  readonly selected: boolean
  readonly disabled?: boolean
  readonly onChoose: () => void
}) {
  return (
    <Button
      variant="unstyled"
      aria-pressed={selected}
      disabled={disabled}
      onClick={onChoose}
      className={cn(
        'flex min-h-28 flex-col items-start gap-1.5 rounded-lg border p-3.5 text-left transition-colors',
        selected
          ? 'border-accent/60 bg-accent-fill/8'
          : 'border-border bg-bg hover:border-border-light hover:bg-bg-hover',
      )}
    >
      <span className="flex items-center gap-2 text-sm font-medium text-text-primary">
        {icon}
        {title}
      </span>
      <span className="text-xs text-text-tertiary">{description}</span>
    </Button>
  )
}

/** Page 2: the person's own folder, a recent one, or the bundled sample project. */
export function FirstRunProjectPage({
  projectPath,
  recentProjects,
  onOpenProject,
  onSelectProjectPath,
}: {
  readonly projectPath: string | null
  readonly recentProjects: readonly string[]
  readonly onOpenProject: () => void
  readonly onSelectProjectPath: (path: string) => Promise<void> | void
}) {
  const [preparing, setPreparing] = useState(false)
  const [failure, setFailure] = useState<string | null>(null)
  const sampleChosen = projectPath !== null && isSampleProjectPath(projectPath)
  const folderChosen = projectPath !== null && !sampleChosen

  async function openSampleProject() {
    setPreparing(true)
    setFailure(null)
    try {
      await onSelectProjectPath(await api.prepareSampleProject())
    } catch (cause) {
      setFailure(ipcFailureMessage(cause, 'Could not create the sample project.'))
    } finally {
      setPreparing(false)
    }
  }

  return (
    <div className="flex flex-col gap-3">
      <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
        <ProjectChoice
          icon={<FolderOpen className="size-4 text-text-tertiary" />}
          title="Open a folder…"
          description={
            folderChosen ? (
              <>
                Using <span className="text-text-secondary">{projectName(projectPath)}</span>
              </>
            ) : (
              'Work on a project you already have.'
            )
          }
          selected={folderChosen}
          onChoose={onOpenProject}
        />
        <ProjectChoice
          icon={<Sparkles className="size-4 text-text-tertiary" />}
          title={preparing ? 'Preparing the sample…' : 'Try the sample project'}
          description="A tiny shopping-cart project with one bug for the agent to find, made on this computer."
          selected={sampleChosen}
          disabled={preparing}
          onChoose={() => void openSampleProject()}
        />
      </div>
      {recentProjects.length > 0 ? (
        <div className="flex flex-wrap items-center gap-1.5 text-xs text-text-tertiary">
          Recent:
          {recentProjects.map((path) => (
            <Button
              key={path}
              size="xs"
              radius="full"
              aria-pressed={path === projectPath}
              onClick={() => void onSelectProjectPath(path)}
            >
              {projectName(path)}
            </Button>
          ))}
        </div>
      ) : null}
      {failure ? (
        <p role="alert" className="text-xs text-error-text">
          {failure}
        </p>
      ) : null}
    </div>
  )
}

/** Page 3: suggested first prompts for the chosen project; the dialog's footer sends one. */
export function FirstRunPromptPage({
  prompts,
  selected,
  onSelect,
  context,
  children,
}: {
  readonly prompts: readonly string[]
  readonly selected: number
  readonly onSelect: (index: number) => void
  /** Where the prompt runs and on which model, under the prompts. */
  readonly context: ReactNode
  /** The optional heard-from question, when the app still asks it. */
  readonly children?: ReactNode
}) {
  return (
    <div className="flex flex-col gap-3">
      <fieldset className="overflow-hidden rounded-md border border-border bg-bg">
        <legend className="sr-only">Suggested prompts</legend>
        {prompts.map((prompt, index) => (
          <label
            key={prompt}
            className="flex cursor-pointer items-start gap-2.5 border-b border-border px-3 py-2.5 text-sm text-text-secondary last:border-b-0 hover:bg-bg-hover has-checked:text-text-primary"
          >
            <input
              type="radio"
              name="first-run-prompt"
              checked={index === selected}
              onChange={() => onSelect(index)}
              className="mt-1 accent-accent"
            />
            <span>{prompt}</span>
          </label>
        ))}
      </fieldset>
      <p className="text-xs text-text-tertiary">{context}</p>
      {children}
    </div>
  )
}
