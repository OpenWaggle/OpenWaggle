import { Check, FolderOpen, Send, Sparkles } from 'lucide-react'
import type { ReactNode } from 'react'
import { useState } from 'react'
import { api } from '@/shared/lib/ipc'
import { ipcFailureMessage } from '@/shared/lib/ipc-error-message'
import { cn } from '@/shared/lib/cn'
import { createRendererLogger } from '@/shared/lib/logger'
import { Button } from '@/shared/ui/Button'
import { FIRST_RUN_PROMPTS, firstRunWorkspace } from '../lib/first-run-prompts'

const logger = createRendererLogger('onboarding/first-run')

interface ChecklistStepProps {
  readonly number: number
  readonly title: string
  readonly done: boolean
  /** What the finished step chose, shown beside its title. */
  readonly summary?: ReactNode
  readonly children?: ReactNode
}

/** One numbered step: its title, a check and summary once done, and its controls until then. */
export function ChecklistStep({ number, title, done, summary, children }: ChecklistStepProps) {
  return (
    <li className="flex gap-3">
      <span
        aria-hidden="true"
        className={cn(
          'mt-0.5 flex size-5 shrink-0 items-center justify-center rounded-full border text-xs font-medium',
          done
            ? 'border-success/40 bg-success/10 text-success'
            : 'border-border-light bg-bg text-text-tertiary',
        )}
      >
        {done ? <Check className="size-3" /> : number}
      </span>
      <div className="flex min-w-0 flex-1 flex-col gap-2">
        <div className="flex min-h-6 flex-wrap items-baseline gap-x-2">
          <h4
            className={cn(
              'text-sm font-medium',
              done ? 'text-text-secondary' : 'text-text-primary',
            )}
          >
            {done ? <span className="sr-only">Done: </span> : null}
            {title}
          </h4>
          {done && summary ? (
            <span className="min-w-0 truncate text-xs text-text-tertiary">{summary}</span>
          ) : null}
        </div>
        {done ? null : children}
      </div>
    </li>
  )
}

/** Step 2: the person's own folder, or the bundled sample project, which needs no repository. */
export function FirstRunProjectStep({
  onOpenProject,
  onSelectProjectPath,
}: {
  readonly onOpenProject: () => void
  readonly onSelectProjectPath: (path: string) => Promise<void> | void
}) {
  const [preparing, setPreparing] = useState(false)
  const [failure, setFailure] = useState<string | null>(null)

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
    <div className="flex flex-col gap-1.5">
      <div className="flex flex-wrap gap-2">
        <Button
          variant="secondary"
          size="sm"
          radius="md"
          leftIcon={<FolderOpen className="size-3.5" />}
          onClick={onOpenProject}
        >
          Open a folder…
        </Button>
        <Button
          variant="secondary"
          size="sm"
          radius="md"
          leftIcon={<Sparkles className="size-3.5" />}
          disabled={preparing}
          onClick={() => void openSampleProject()}
        >
          {preparing ? 'Preparing…' : 'Try the sample project'}
        </Button>
      </div>
      <p className="text-xs text-text-tertiary">
        The sample is a tiny project with one bug, made on this computer. You can also skip this
        step: a chat needs no folder.
      </p>
      {failure ? (
        <p role="alert" className="text-xs text-error-text">
          {failure}
        </p>
      ) : null}
    </div>
  )
}

/** Step 3: a first prompt that fits where the person works, sent in one click. */
export function FirstRunPromptStep({
  projectPath,
  modelReady,
  onSendPrompt,
}: {
  readonly projectPath: string | null
  readonly modelReady: boolean
  readonly onSendPrompt: (prompt: string) => Promise<void>
}) {
  const [sending, setSending] = useState(false)
  const prompt = FIRST_RUN_PROMPTS[firstRunWorkspace(projectPath)]

  async function send() {
    setSending(true)
    try {
      await onSendPrompt(prompt)
    } catch (error) {
      // The composer's send path shows its own toast; this only keeps the rejection handled.
      logger.warn('Failed to send the first-run prompt', { error: String(error) })
    } finally {
      setSending(false)
    }
  }

  return (
    <div className="flex flex-col gap-2">
      <blockquote className="rounded-md border border-border bg-bg px-3 py-2 text-sm text-text-secondary">
        {prompt}
      </blockquote>
      <div className="flex flex-wrap items-center gap-3">
        <Button
          variant="primary"
          size="sm"
          radius="md"
          leftIcon={<Send className="size-3.5" />}
          disabled={!modelReady || sending}
          onClick={() => void send()}
        >
          {sending ? 'Sending…' : 'Send this prompt'}
        </Button>
        <span className="text-xs text-text-tertiary">
          {modelReady ? 'Or write your own below.' : 'Connect a provider first.'}
        </span>
      </div>
    </div>
  )
}
