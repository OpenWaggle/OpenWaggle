import type { UsageStatisticsHeardFromAnswer } from '@shared/usage-statistics/heard-from'
import { X } from 'lucide-react'
import type { ReactNode } from 'react'
import { useId, useState } from 'react'
import { cn } from '@/shared/lib/cn'
import { projectName } from '@/shared/lib/format'
import { createRendererLogger } from '@/shared/lib/logger'
import { Button } from '@/shared/ui/Button'
import { ModalDialog } from '@/shared/ui/ModalDialog'
import { useFirstRunModel } from '../hooks/useFirstRunModel'
import { useHeardFromQuestion } from '../hooks/useHeardFromQuestion'
import { firstRunPrompts, isSampleProjectPath } from '../lib/first-run-prompts'
import { useFirstRunStore } from '../state/first-run-store'
import { FirstRunHeardFrom } from './FirstRunHeardFrom'
import { FirstRunProjectPage, FirstRunPromptPage } from './FirstRunPages'
import { FirstRunProviderPage, type SettingsLink } from './FirstRunProviderPage'

const logger = createRendererLogger('onboarding/first-run')

export interface FirstRunDialogProps {
  readonly projectPath: string | null
  readonly recentProjects: readonly string[]
  readonly onOpenProject: () => void
  readonly onSelectProjectPath: (path: string) => Promise<void> | void
  /** Sends the chosen prompt as a new Session's first message, as a typed one would be. */
  readonly onSendPrompt: (prompt: string) => Promise<void>
  /**
   * Links to Settings › Connections, made by the eager caller: a router import here would split
   * the router's link module out of the first load into a chunk of its own.
   */
  readonly settingsLink: (label: ReactNode, onLeave: () => void) => ReactNode
}

const PAGES = [
  {
    step: 'Connect a model',
    title: 'Connect a model provider',
    description: 'OpenWaggle runs on your own model account. Connect one to start.',
    blocked: 'Connect a provider to continue',
  },
  {
    step: 'Choose a project',
    title: 'Choose a project',
    description: 'The agent works inside a folder: one of yours, or a small sample.',
    blocked: 'Choose a project to continue',
  },
  {
    step: 'Send a prompt',
    title: 'Send your first prompt',
    description: 'Pick one to start. The reply streams into a new session.',
    blocked: 'Connect a provider first',
  },
] as const

type PageIndex = 0 | 1 | 2
const PROVIDER_PAGE: PageIndex = 0
const PROJECT_PAGE: PageIndex = 1
const PROMPT_PAGE: PageIndex = 2

function firstPageLeft(modelReady: boolean, projectPath: string | null) {
  if (!modelReady) return PROVIDER_PAGE
  return projectPath === null ? PROJECT_PAGE : PROMPT_PAGE
}

function Stepper({ page }: { readonly page: PageIndex }) {
  return (
    <ol className="mt-3 flex gap-1.5">
      {PAGES.map((entry, index) => (
        <li
          key={entry.step}
          aria-current={index === page ? 'step' : undefined}
          className={cn(
            'flex flex-1 flex-col gap-1.5 text-xs',
            index <= page ? 'text-text-primary' : 'text-text-tertiary',
          )}
        >
          <span
            aria-hidden="true"
            className={cn('h-0.5 rounded-full', index <= page ? 'bg-accent' : 'bg-border-light')}
          />
          {entry.step}
        </li>
      ))}
    </ol>
  )
}

/** Where the chosen prompt runs, and on which model. */
function PromptContext({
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

function DialogFooter({
  page,
  canContinue,
  sending,
  onSkip,
  onMove,
  onSend,
}: {
  readonly page: PageIndex
  readonly canContinue: boolean
  readonly sending: boolean
  readonly onSkip: () => void
  readonly onMove: (page: PageIndex) => void
  readonly onSend: () => void
}) {
  return (
    <footer className="flex shrink-0 items-center gap-2 border-t border-border px-5 py-3">
      <Button variant="ghost" size="sm" disabled={sending} onClick={onSkip}>
        Skip for now
      </Button>
      <span className="flex-1" />
      {canContinue ? null : (
        <span className="text-xs text-text-tertiary">{PAGES[page].blocked}</span>
      )}
      {page > PROVIDER_PAGE ? (
        <Button
          size="sm"
          disabled={sending}
          onClick={() => onMove(page === PROMPT_PAGE ? PROJECT_PAGE : PROVIDER_PAGE)}
        >
          Back
        </Button>
      ) : null}
      {page === PROMPT_PAGE ? (
        <Button variant="primary" size="sm" disabled={!canContinue || sending} onClick={onSend}>
          {sending ? 'Sending…' : 'Send prompt'}
        </Button>
      ) : (
        <Button
          variant="primary"
          size="sm"
          disabled={!canContinue}
          onClick={() => onMove(page === PROVIDER_PAGE ? PROJECT_PAGE : PROMPT_PAGE)}
        >
          Next
        </Button>
      )}
    </footer>
  )
}

/**
 * Which page shows: the first page left once the catalog and any model write have settled, then
 * wherever the person moves it, so connecting a provider never skips its page.
 */
function useFirstRunPage(setup: ReturnType<typeof useFirstRunModel>, projectPath: string | null) {
  const [chosenPage, setChosenPage] = useState<PageIndex | null>(null)
  const openingPage = firstPageLeft(setup.modelReady, projectPath)
  if (chosenPage === null && !setup.settling) setChosenPage(openingPage)
  return [chosenPage ?? openingPage, setChosenPage] as const
}

/**
 * The first-run dialog (docs/specs/first-run-onboarding.md): connect a provider (with a model
 * enabled for it), choose a project, and send a first prompt, one page each. It opens on the first
 * page left; Skip, Escape, Close, a link to Settings and Send all end the first run for good.
 */
export function FirstRunDialog({
  projectPath,
  recentProjects,
  onOpenProject,
  onSelectProjectPath,
  onSendPrompt,
  settingsLink,
}: FirstRunDialogProps) {
  const headingId = useId()
  const finish = useFirstRunStore((state) => state.finish)
  const setup = useFirstRunModel()
  const heardFrom = useHeardFromQuestion()
  const [page, setPage] = useFirstRunPage(setup, projectPath)
  const [heardFromChoice, setHeardFromChoice] = useState<UsageStatisticsHeardFromAnswer | null>(
    null,
  )
  const [promptIndex, setPromptIndex] = useState(0)
  const [sending, setSending] = useState(false)

  const prompts = projectPath === null ? [] : firstRunPrompts(projectPath)
  const canContinue =
    page === PROVIDER_PAGE
      ? setup.modelReady
      : page === PROJECT_PAGE
        ? projectPath !== null
        : setup.modelReady && prompts.length > 0
  const current = PAGES[page]

  /** The heard-from choice is saved once, as the dialog closes; none sends nothing. */
  function saveHeardFrom() {
    if (heardFrom.visible && heardFromChoice !== null) heardFrom.answer(heardFromChoice)
  }

  /** A link to Settings saves the heard-from choice, as every other way out does. */
  const leaveForSettings: SettingsLink = (label) => settingsLink(label, saveHeardFrom)

  function close() {
    saveHeardFrom()
    finish()
  }

  async function send() {
    const prompt = prompts[promptIndex]
    if (prompt === undefined) return
    setSending(true)
    saveHeardFrom()
    try {
      // The send path reports its own failure in a toast; the dialog is done either way.
      await onSendPrompt(prompt)
    } catch (error) {
      logger.warn('Failed to send the first-run prompt', { error: String(error) })
    } finally {
      setSending(false)
      finish()
    }
  }

  return (
    <ModalDialog
      labelledBy={headingId}
      onClose={close}
      dismissible={!sending}
      // The Welcome screen centres its text, and the dialog sits inside it.
      className="max-w-150 overflow-hidden text-left open:flex open:flex-col"
    >
      <header className="shrink-0 px-5 pt-4 pb-3">
        <div className="flex items-center justify-between gap-3">
          <h2 id={headingId} className="text-base font-medium text-text-primary">
            Welcome to OpenWaggle
          </h2>
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label="Close and skip setup"
            disabled={sending}
            onClick={close}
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
      <div className="min-h-0 flex-1 overflow-y-auto px-5 pb-4">
        {page === PROVIDER_PAGE ? (
          <FirstRunProviderPage setup={setup} settingsLink={leaveForSettings} />
        ) : page === PROJECT_PAGE ? (
          <FirstRunProjectPage
            projectPath={projectPath}
            recentProjects={recentProjects}
            onOpenProject={onOpenProject}
            onSelectProjectPath={onSelectProjectPath}
          />
        ) : (
          <FirstRunPromptPage
            prompts={prompts}
            selected={promptIndex}
            onSelect={setPromptIndex}
            context={
              projectPath === null ? null : (
                <PromptContext projectPath={projectPath} modelName={setup.model?.name ?? null} />
              )
            }
          >
            {heardFrom.visible ? (
              <FirstRunHeardFrom choice={heardFromChoice} onChoose={setHeardFromChoice} />
            ) : null}
          </FirstRunPromptPage>
        )}
      </div>
      <DialogFooter
        page={page}
        canContinue={canContinue}
        sending={sending}
        onSkip={close}
        onMove={setPage}
        onSend={() => void send()}
      />
    </ModalDialog>
  )
}
