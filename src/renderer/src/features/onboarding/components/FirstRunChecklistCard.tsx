import { type ReactNode, useId } from 'react'
import { useProviderStore } from '@/features/providers/state'
import { projectName } from '@/shared/lib/format'
import { Button } from '@/shared/ui/Button'
import { useFirstRunChecklist } from '../hooks/useFirstRunChecklist'
import { isSampleProjectPath } from '../lib/first-run-prompts'
import { FirstRunProviderStep } from './FirstRunProviderStep'
import { ChecklistStep, FirstRunProjectStep, FirstRunPromptStep } from './FirstRunSteps'

export interface FirstRunChecklistProps {
  readonly projectPath: string | null
  readonly onOpenProject: () => void
  readonly onSelectProjectPath: (path: string) => Promise<void> | void
  readonly onSendPrompt: (prompt: string) => Promise<void>
  /**
   * The link to Settings › Connections, made by the eager caller: a router import here would split
   * the router's link module out of the first load into a chunk of its own.
   */
  readonly connectionsLink: ReactNode
}

const STEP = { provider: 1, project: 2, prompt: 3 } as const
const STEP_COUNT = STEP.prompt

/** Why a connected provider has no model to run: one the person turned off, or none enabled. */
function NoEnabledModelNotice({ connectionsLink }: { readonly connectionsLink: ReactNode }) {
  return (
    <p className="text-xs text-text-tertiary">
      A provider is connected, but none of its models is enabled. Turn one on in {connectionsLink}.
    </p>
  )
}

/**
 * The Welcome screen's first-run checklist (docs/specs/first-run-checklist.md): connect a
 * provider (with a model enabled for it), choose a folder or the sample project, and send a first
 * prompt. `FirstRunChecklist` loads it only while the first run lasts; it never blocks the
 * composer below, and Hide puts it away for good.
 */
export function FirstRunChecklistCard({
  projectPath,
  onOpenProject,
  onSelectProjectPath,
  onSendPrompt,
  connectionsLink,
}: FirstRunChecklistProps) {
  const headingId = useId()
  const checklist = useFirstRunChecklist()
  const providerModels = useProviderStore((state) => state.providerModels)
  const providersLoading = useProviderStore((state) => state.isLoading)

  const doneCount = (checklist.modelReady ? 1 : 0) + (projectPath ? 1 : 0)
  const projectSummary = projectPath
    ? isSampleProjectPath(projectPath)
      ? 'The sample project'
      : projectName(projectPath)
    : null

  return (
    <section
      aria-labelledby={headingId}
      className="mt-8 w-full max-w-140 rounded-lg border border-border bg-bg-secondary px-4 py-3 text-left"
    >
      <div className="flex items-start justify-between gap-3">
        <div className="flex min-w-0 flex-col gap-0.5">
          <h3 id={headingId} className="text-sm font-medium text-text-primary">
            Get to your first reply
          </h3>
          <p className="text-xs text-text-tertiary">
            {doneCount} of {STEP_COUNT} done. Everything here is also in Settings.
          </p>
        </div>
        <Button
          variant="ghost"
          size="xs"
          radius="md"
          aria-label="Hide the setup checklist"
          onClick={checklist.hide}
        >
          Hide
        </Button>
      </div>
      <ol className="mt-4 flex flex-col gap-4">
        <ChecklistStep
          number={STEP.provider}
          title="Connect a model provider"
          done={checklist.modelReady}
          summary={
            checklist.model
              ? `Using ${checklist.model.name} from ${checklist.model.providerName}`
              : null
          }
        >
          {checklist.providerConnected ? (
            <NoEnabledModelNotice connectionsLink={connectionsLink} />
          ) : (
            <FirstRunProviderStep
              providers={providerModels}
              loading={providersLoading}
              connectionsLink={connectionsLink}
            />
          )}
        </ChecklistStep>
        <ChecklistStep
          number={STEP.project}
          title="Choose where to work"
          done={projectPath !== null}
          summary={projectSummary}
        >
          <FirstRunProjectStep
            onOpenProject={onOpenProject}
            onSelectProjectPath={onSelectProjectPath}
          />
        </ChecklistStep>
        <ChecklistStep number={STEP.prompt} title="Send your first prompt" done={false}>
          <FirstRunPromptStep
            projectPath={projectPath}
            modelReady={checklist.modelReady}
            onSendPrompt={onSendPrompt}
          />
        </ChecklistStep>
      </ol>
    </section>
  )
}
