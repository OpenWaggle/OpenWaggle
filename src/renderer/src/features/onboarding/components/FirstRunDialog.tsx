import type { UsageStatisticsHeardFromAnswer } from '@shared/usage-statistics/heard-from'
import type { ReactNode } from 'react'
import { useId, useState } from 'react'
import { createRendererLogger } from '@/shared/lib/logger'
import { ModalDialog } from '@/shared/ui/ModalDialog'
import { useFirstRunModel } from '../hooks/useFirstRunModel'
import { useFirstRunModelChoices } from '../hooks/useFirstRunModelChoices'
import { useFirstRunSetup } from '../hooks/useFirstRunSetup'
import { useHeardFromQuestion } from '../hooks/useHeardFromQuestion'
import { FIRST_RUN_HOST } from '../lib/first-run-host'
import type { FirstRunStoreHandle } from '../state/first-run-store'
import { firstRunPrompts } from '../lib/first-run-prompts'
import {
  blockedReason,
  DialogFooter,
  DialogHeader,
  FIRST_RUN_PAGES,
  type FirstRunPageId,
  useLeaveForSettings,
  nextLabel,
  PromptContext,
} from './FirstRunDialogParts'
import { FirstRunHeardFrom } from './FirstRunHeardFrom'
import { FirstRunModelsPage } from './FirstRunModelsPage'
import { FirstRunProjectPage, FirstRunPromptPage } from './FirstRunPages'
import { FirstRunProviderPage } from './FirstRunProviderPage'
import { FirstRunSetupPage } from './FirstRunSetupPage'

const logger = createRendererLogger('onboarding/first-run')

export interface FirstRunDialogProps {
  readonly projectPath: string | null
  readonly recentProjects: readonly string[]
  readonly onOpenProject: () => void
  readonly onSelectProjectPath: (path: string) => Promise<void> | void
  /** Sends the chosen prompt as a new Session's first message, as a typed one would be. */
  readonly onSendPrompt: (prompt: string) => Promise<void>
  /** The first-run store, handed over by the first load: importing it would split it out. */
  readonly store: FirstRunStoreHandle
}

const LAST_PAGE = FIRST_RUN_PAGES.length - 1

function pageIndex(id: FirstRunPageId) {
  return FIRST_RUN_PAGES.findIndex((entry) => entry.id === id)
}

/**
 * Which page shows: Connect while no provider is connected, otherwise Models, once the window's
 * first catalog read ended; then wherever the person moves it, so connecting a provider never
 * skips its page.
 */
function useFirstRunPage(setup: ReturnType<typeof useFirstRunModel>) {
  const [chosenPage, setChosenPage] = useState<number | null>(null)
  const openingPage = pageIndex(setup.providerConnected ? 'models' : 'provider')
  if (chosenPage === null && !setup.settling) setChosenPage(openingPage)
  return [chosenPage ?? openingPage, setChosenPage] as const
}

/**
 * The first-run dialog (docs/specs/first-run-onboarding.md): connect a provider, choose its
 * models and the default, bring the setup of other tools, choose a project, and send a first
 * prompt, one page each. Skip, Escape, Close, a link to Settings and Send all end the first run
 * for good.
 */
export function FirstRunDialog({
  projectPath,
  recentProjects,
  onOpenProject,
  onSelectProjectPath,
  onSendPrompt,
  store,
}: FirstRunDialogProps) {
  const headingId = useId()
  const finish = () => store.getState().finish()
  const setup = useFirstRunModel(FIRST_RUN_HOST.rule)
  const choices = useFirstRunModelChoices(setup, store)
  const imports = useFirstRunSetup()
  const heardFrom = useHeardFromQuestion()
  const [page, setPage] = useFirstRunPage(setup)
  const [heardFromChoice, setHeardFromChoice] = useState<UsageStatisticsHeardFromAnswer | null>(
    null,
  )
  const [promptIndex, setPromptIndex] = useState(0)
  const [sending, setSending] = useState(false)

  const prompts = projectPath === null ? [] : firstRunPrompts(projectPath)
  const current = FIRST_RUN_PAGES[page] ?? FIRST_RUN_PAGES[0]

  /** The heard-from choice is saved once, as the dialog closes; none sends nothing. */
  function saveHeardFrom() {
    if (heardFrom.visible && heardFromChoice !== null) heardFrom.answer(heardFromChoice)
  }

  /** Leaving for Settings saves the heard-from choice and ends the first run, as Skip does. */
  const leaveForSettings = useLeaveForSettings(() => {
    saveHeardFrom()
    finish()
  })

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

  async function next() {
    if (current.id === 'prompt') return send()
    if (current.id === 'models') choices.keepShownDefault()
    if (current.id === 'setup' && !(await imports.importChecked())) return
    setPage(Math.min(page + 1, LAST_PAGE))
  }

  const pageBodies: Readonly<Record<FirstRunPageId, () => ReactNode>> = {
    provider: () => <FirstRunProviderPage setup={setup} settingsLink={leaveForSettings} />,
    models: () => <FirstRunModelsPage setup={setup} choices={choices} />,
    setup: () => <FirstRunSetupPage setup={imports} />,
    project: () => (
      <FirstRunProjectPage
        projectPath={projectPath}
        recentProjects={recentProjects}
        onOpenProject={onOpenProject}
        onSelectProjectPath={onSelectProjectPath}
      />
    ),
    prompt: () => (
      <FirstRunPromptPage
        prompts={prompts}
        selected={promptIndex}
        onSelect={setPromptIndex}
        context={
          projectPath === null ? null : (
            <PromptContext projectPath={projectPath} modelName={setup.defaultModel?.name ?? null} />
          )
        }
      >
        {heardFrom.visible ? (
          <FirstRunHeardFrom choice={heardFromChoice} onChoose={setHeardFromChoice} />
        ) : null}
      </FirstRunPromptPage>
    ),
  }

  return (
    <ModalDialog
      labelledBy={headingId}
      onClose={close}
      dismissible={!sending && !imports.importing}
      // The Welcome screen centres its text, and the dialog sits inside it.
      className="max-w-150 overflow-hidden text-left open:flex open:flex-col"
    >
      <DialogHeader
        headingId={headingId}
        page={page}
        closeDisabled={sending || imports.importing}
        onClose={close}
      />
      <div className="min-h-0 flex-1 overflow-y-auto px-5 pb-4">{pageBodies[current.id]()}</div>
      <DialogFooter
        page={page}
        blocked={blockedReason(current.id, {
          setup,
          setupLoading: imports.loading,
          projectChosen: projectPath !== null,
          promptCount: prompts.length,
        })}
        nextLabel={nextLabel(current.id, sending, imports)}
        busy={sending || imports.importing}
        onSkip={close}
        onBack={() => setPage(Math.max(page - 1, 0))}
        onNext={() => void next()}
      />
    </ModalDialog>
  )
}
