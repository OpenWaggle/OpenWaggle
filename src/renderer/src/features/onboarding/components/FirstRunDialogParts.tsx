import { useNavigate } from '@tanstack/react-router'
import { match } from '@openwaggle/ts-match'
import { X } from 'lucide-react'
import type { ReactNode } from 'react'
import type { useFirstRunModel } from '../hooks/useFirstRunModel'
import { cn } from '@/shared/lib/cn'
import { projectName } from '@/shared/lib/format'
import { Button } from '@/shared/ui/Button'
import { isSampleProjectPath } from '../lib/first-run-prompts'

/** The dialog's pages, in order (docs/specs/first-run-onboarding.md). */
export const FIRST_RUN_PAGES = [
  {
    id: 'provider',
    step: 'Connect',
    title: 'Connect a model provider',
    description: 'OpenWaggle runs on your own model account. Connect one to start.',
  },
  {
    id: 'models',
    step: 'Models',
    title: 'Choose your models',
    description: 'Each provider starts with its recommended model. Turn on the ones you want.',
  },
  {
    id: 'setup',
    step: 'Your setup',
    title: 'Bring your setup',
    description: 'What you already use in other tools, and how much agents may do on their own.',
  },
  {
    id: 'project',
    step: 'Project',
    title: 'Choose a project',
    description: 'The agent works inside a folder: one of yours, or a small sample.',
  },
  {
    id: 'prompt',
    step: 'First prompt',
    title: 'Send your first prompt',
    description: 'Pick one to start. The reply streams into a new session.',
  },
] as const

export type FirstRunPageId = (typeof FIRST_RUN_PAGES)[number]['id']

function Stepper({ page }: { readonly page: number }) {
  return (
    <ol className="mt-3 flex gap-1.5">
      {FIRST_RUN_PAGES.map((entry, index) => (
        <li
          key={entry.id}
          aria-current={index === page ? 'step' : undefined}
          className={cn(
            'flex min-w-0 flex-1 flex-col gap-1.5 text-xs',
            index <= page ? 'text-text-primary' : 'text-text-tertiary',
          )}
        >
          <span
            aria-hidden="true"
            className={cn(
              'h-0.5 rounded-full',
              index <= page ? 'bg-accent-fill' : 'bg-border-light',
            )}
          />
          <span className="truncate">{entry.step}</span>
        </li>
      ))}
    </ol>
  )
}

/** Where the chosen prompt runs, and on which model. */
export function PromptContext({
  projectPath,
  modelName,
}: {
  readonly projectPath: string
  readonly modelName: string | null
}) {
  return (
    <>
      In{' '}
      <span className="text-text-secondary">
        {isSampleProjectPath(projectPath) ? 'the sample project' : projectName(projectPath)}
      </span>
      {modelName ? (
        <>
          {' '}
          with <span className="text-text-secondary">{modelName}</span>
        </>
      ) : null}
      .
    </>
  )
}

export function DialogFooter({
  page,
  blocked,
  nextLabel,
  busy,
  onSkip,
  onBack,
  onNext,
}: {
  readonly page: number
  /** Why **Next** is disabled; null when the page is done. */
  readonly blocked: string | null
  readonly nextLabel: ReactNode
  /** A write or the send is running: nothing else may start. */
  readonly busy: boolean
  readonly onSkip: () => void
  readonly onBack: () => void
  readonly onNext: () => void
}) {
  return (
    <footer className="flex shrink-0 items-center gap-2 border-t border-border px-5 py-3">
      <Button variant="ghost" size="sm" disabled={busy} onClick={onSkip}>
        Skip for now
      </Button>
      <span className="flex-1" />
      {blocked === null ? null : <span className="text-xs text-text-tertiary">{blocked}</span>}
      {page > 0 ? (
        <Button size="sm" disabled={busy} onClick={onBack}>
          Back
        </Button>
      ) : null}
      <Button variant="primary" size="sm" disabled={blocked !== null || busy} onClick={onNext}>
        {nextLabel}
      </Button>
    </footer>
  )
}

/** Why **Next** is disabled on page `page`; null when the page is done. */
export function blockedReason(
  page: FirstRunPageId,
  state: {
    readonly setup: ReturnType<typeof useFirstRunModel>
    readonly setupLoading: boolean
    readonly projectChosen: boolean
    readonly promptCount: number
  },
) {
  const { setup } = state
  return match(page)
    .with('provider', () => (setup.providerConnected ? null : 'Connect a provider to continue'))
    .with('models', () => {
      if (setup.modelsDone) return null
      return setup.providerWithoutModels
        ? `Pick at least one ${setup.providerWithoutModels.displayName} model`
        : 'Turn on a model to continue'
    })
    .with('setup', () => (state.setupLoading ? 'Looking for your setup…' : null))
    .with('project', () => (state.projectChosen ? null : 'Choose a project to continue'))
    .with('prompt', () =>
      setup.modelReady && state.promptCount > 0 ? null : 'Turn on a model first',
    )
    .exhaustive()
}

/** The primary button's words on page `page`. */
export function nextLabel(
  page: FirstRunPageId,
  sending: boolean,
  imports: { readonly importing: boolean; readonly checkedCount: number },
) {
  if (page === 'prompt') return sending ? 'Sending…' : 'Send prompt'
  if (page !== 'setup') return 'Next'
  if (imports.importing) return 'Importing…'
  return imports.checkedCount > 0 ? `Import ${imports.checkedCount} and continue` : 'Next'
}

export function DialogHeader({
  headingId,
  page,
  closeDisabled,
  onClose,
}: {
  readonly headingId: string
  readonly page: number
  readonly closeDisabled: boolean
  readonly onClose: () => void
}) {
  const current = FIRST_RUN_PAGES[page] ?? FIRST_RUN_PAGES[0]
  return (
    <header className="shrink-0 px-5 pt-4 pb-3">
      <div className="flex items-center justify-between gap-3">
        <h2 id={headingId} className="text-base font-medium text-text-primary">
          Welcome to OpenWaggle
        </h2>
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label="Close and skip setup"
          disabled={closeDisabled}
          onClick={onClose}
        >
          <X className="size-4" />
        </Button>
      </div>
      <Stepper page={page} />
      <p className="mt-4 text-sm font-medium text-text-primary">
        {page + 1}. {current.title}
      </p>
      <p className="text-xs text-text-tertiary">{current.description}</p>
    </header>
  )
}

/**
 * A link to Settings › Connections that runs `leave` first. A link-styled button with `navigate`,
 * not the router's `Link`, whose module is not in the first load.
 */
export function useLeaveForSettings(leave: () => void) {
  const navigate = useNavigate()
  return (label: ReactNode) => (
    <Button
      variant="link"
      size="none"
      onClick={() => {
        leave()
        void navigate({ to: '/settings/$tab', params: { tab: 'connections' } })
      }}
    >
      {label}
    </Button>
  )
}
