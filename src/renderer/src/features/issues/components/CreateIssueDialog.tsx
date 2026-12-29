import type {
  IssuePageList,
  IssueProjectRepository,
  IssueRepositoryReadTarget,
} from '@shared/types/issue-page'
import type { IssueTemplate, IssueTemplatesResult } from '@shared/types/issue-tracker'
import { Loader2, X } from 'lucide-react'
import { useEffect, useId, useState } from 'react'
import { useIssueTemplates } from '@/queries/issue-page'
import { useIssueCreate } from '@/queries/issue-page-writes'
import { Button } from '@/shared/ui/Button'
import { ModalDialog } from '@/shared/ui/ModalDialog'
import { Select } from '@/shared/ui/Select'
import { TextInput } from '@/shared/ui/TextInput'
import { creatableProjects } from '../lib/issue-list-model'
import { CreateIssueEditor, type IssueCreateSubmission } from './CreateIssueEditor'
import { IssueTemplateChooser } from './IssueTemplateChooser'

const CUSTOM_REPO_VALUE = '__custom__'
const CUSTOM_REPO_DEBOUNCE_MS = 400
const MIN_REPO_SEGMENTS = 2

function isValidRepoSlug(value: string) {
  const trimmed = value.trim()
  if (trimmed === '' || /\s/u.test(trimmed)) return false
  const segments = trimmed.split('/')
  return segments.length >= MIN_REPO_SEGMENTS && segments.every((segment) => segment.length > 0)
}

interface TargetSelection {
  readonly key: string
  readonly target: IssueRepositoryReadTarget | null
}

function resolveTarget(
  projects: readonly IssueProjectRepository[],
  selectedProjectKey: string,
  customHostKey: string,
  customRepo: string,
  creatableHosts: readonly { readonly tracker: string; readonly host: string }[],
) {
  if (selectedProjectKey !== CUSTOM_REPO_VALUE) {
    const project = projects.find(
      (entry) => `${entry.tracker}:${entry.host}:${entry.repository}` === selectedProjectKey,
    )
    if (project !== undefined) {
      const resolved: TargetSelection = {
        key: selectedProjectKey,
        target: {
          tracker: project.tracker,
          host: project.host,
          repository: project.repository,
          projectPath: project.projectPath,
        },
      }
      return resolved
    }
  }
  const hostEntry = creatableHosts.find(
    (entry) => `${entry.tracker}:${entry.host}` === customHostKey,
  )
  const repo = customRepo.trim()
  if (hostEntry === undefined || !isValidRepoSlug(repo)) {
    const none: TargetSelection = { key: CUSTOM_REPO_VALUE, target: null }
    return none
  }
  const custom: TargetSelection = {
    key: `${hostEntry.tracker}:${hostEntry.host}:${repo}`,
    target: { tracker: hostEntry.tracker, host: hostEntry.host, repository: repo },
  }
  return custom
}

function RepositoryTemplatesStep({
  target,
  submission,
  onCancel,
  onCreated,
}: {
  readonly target: IssueRepositoryReadTarget
  readonly submission: IssueCreateSubmission
  readonly onCancel: () => void
  readonly onCreated: (url: string) => void
}) {
  const { outcome, loading } = useIssueTemplates(target)
  const [choice, setChoice] = useState<
    | { readonly kind: 'choosing' }
    | { readonly kind: 'blank' }
    | { readonly kind: 'template'; readonly template: IssueTemplate }
  >({ kind: 'choosing' })

  if (loading && outcome === null) {
    return (
      <output
        aria-live="polite"
        className="flex items-center justify-center gap-2 py-8 text-xs text-text-tertiary"
      >
        <Loader2 aria-hidden="true" className="size-4 animate-spin motion-reduce:animate-none" />
        Loading repository templates…
      </output>
    )
  }

  const templatesResult: IssueTemplatesResult | null = outcome?.ok === true ? outcome.value : null
  const hasTemplates =
    templatesResult !== null &&
    (templatesResult.templates.length > 0 || templatesResult.contactLinks.length > 0)

  if (hasTemplates && choice.kind === 'choosing') {
    return (
      <IssueTemplateChooser
        result={templatesResult}
        onSelectTemplate={(template) => setChoice({ kind: 'template', template })}
        onSelectBlank={() => setChoice({ kind: 'blank' })}
      />
    )
  }

  const selectedTemplate = choice.kind === 'template' ? choice.template : null
  const editorKey = selectedTemplate === null ? 'blank' : `template:${selectedTemplate.id}`

  return (
    <CreateIssueEditor
      key={editorKey}
      target={target}
      template={selectedTemplate}
      hasTemplates={hasTemplates}
      submission={submission}
      onChangeTemplate={() => setChoice({ kind: 'choosing' })}
      onCancel={onCancel}
      onCreated={onCreated}
    />
  )
}

function CustomRepositoryInputs({
  hosts,
  hostKey,
  repoDraft,
  pending,
  onHostChange,
  onDraftChange,
  onCommit,
}: {
  readonly hosts: readonly { readonly tracker: string; readonly host: string }[]
  readonly hostKey: string
  readonly repoDraft: string
  readonly pending: boolean
  readonly onHostChange: (next: string) => void
  readonly onDraftChange: (next: string) => void
  readonly onCommit: () => void
}) {
  return (
    <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
      <Select
        aria-label="Host"
        value={hostKey}
        disabled={pending}
        onChange={(event) => onHostChange(event.target.value)}
      >
        {hosts.map((entry) => {
          const key = `${entry.tracker}:${entry.host}`
          return (
            <option key={key} value={key}>
              {entry.host}
            </option>
          )
        })}
      </Select>
      <TextInput
        aria-label="Repository owner and name"
        inputSize="sm"
        placeholder="owner/repository"
        value={repoDraft}
        readOnly={pending}
        onChange={(event) => onDraftChange(event.target.value)}
        onBlur={onCommit}
        onKeyDown={(event) => {
          if (event.key !== 'Enter') return
          event.preventDefault()
          onCommit()
        }}
      />
    </div>
  )
}

export function CreateIssueDialog({
  result,
  onClose,
  onCreated,
}: {
  readonly result: IssuePageList | null
  readonly onClose: () => void
  readonly onCreated: (url: string) => void
}) {
  const titleId = useId()
  const repoSelectId = useId()
  const submission = useIssueCreate()
  const projects = creatableProjects(result)
  const creatableHosts = (result?.hosts ?? [])
    .filter((part) => part.capabilities?.create !== false)
    .map((part) => ({ tracker: part.tracker, host: part.host }))

  const initialProjectKey =
    projects[0] === undefined
      ? CUSTOM_REPO_VALUE
      : `${projects[0].tracker}:${projects[0].host}:${projects[0].repository}`
  const initialHostKey =
    creatableHosts[0] === undefined ? '' : `${creatableHosts[0].tracker}:${creatableHosts[0].host}`

  const [selectedProjectKey, setSelectedProjectKey] = useState(initialProjectKey)
  const [customHostKey, setCustomHostKey] = useState(initialHostKey)
  const [customRepoDraft, setCustomRepoDraft] = useState('')
  const [committedCustomRepo, setCommittedCustomRepo] = useState('')

  useEffect(() => {
    if (selectedProjectKey !== CUSTOM_REPO_VALUE) return
    const trimmed = customRepoDraft.trim()
    if (trimmed === committedCustomRepo) return
    const timer = window.setTimeout(() => {
      setCommittedCustomRepo(trimmed)
    }, CUSTOM_REPO_DEBOUNCE_MS)
    return () => window.clearTimeout(timer)
  }, [selectedProjectKey, customRepoDraft, committedCustomRepo])

  const resolved = resolveTarget(
    projects,
    selectedProjectKey,
    customHostKey,
    committedCustomRepo,
    creatableHosts,
  )

  return (
    <ModalDialog
      labelledBy={titleId}
      onClose={onClose}
      dismissible={!submission.pending}
      className="flex max-w-170 flex-col overflow-hidden p-0"
    >
      <div className="flex h-12 shrink-0 items-center justify-between border-b border-border px-4">
        <h2 id={titleId} className="text-sm font-semibold text-text-primary">
          New issue
        </h2>
        <Button
          variant="ghost"
          size="icon-sm"
          disabled={submission.pending}
          aria-label="Close"
          title="Close"
          onClick={onClose}
        >
          <X className="size-4" aria-hidden="true" />
        </Button>
      </div>

      <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto p-4">
        <div className="flex flex-col gap-2">
          <label htmlFor={repoSelectId} className="text-xs font-medium text-text-secondary">
            Repository
          </label>
          <Select
            id={repoSelectId}
            value={selectedProjectKey}
            disabled={submission.pending}
            onChange={(event) => setSelectedProjectKey(event.target.value)}
          >
            {projects.map((project) => {
              const key = `${project.tracker}:${project.host}:${project.repository}`
              return (
                <option key={key} value={key}>
                  {project.repository} ({project.host})
                </option>
              )
            })}
            {creatableHosts.length > 0 ? (
              <option value={CUSTOM_REPO_VALUE}>Other repository…</option>
            ) : null}
          </Select>

          {selectedProjectKey === CUSTOM_REPO_VALUE && creatableHosts.length > 0 ? (
            <CustomRepositoryInputs
              hosts={creatableHosts}
              hostKey={customHostKey}
              repoDraft={customRepoDraft}
              pending={submission.pending}
              onHostChange={setCustomHostKey}
              onDraftChange={setCustomRepoDraft}
              onCommit={() => setCommittedCustomRepo(customRepoDraft.trim())}
            />
          ) : null}
        </div>

        {resolved.target === null ? (
          <p className="text-xs text-text-tertiary">
            Enter a repository as <code className="font-mono">owner/name</code> to load templates
            and create an issue.
          </p>
        ) : (
          <RepositoryTemplatesStep
            key={resolved.key}
            target={resolved.target}
            submission={submission}
            onCancel={onClose}
            onCreated={(url) => {
              onClose()
              onCreated(url)
            }}
          />
        )}
      </div>
    </ModalDialog>
  )
}
