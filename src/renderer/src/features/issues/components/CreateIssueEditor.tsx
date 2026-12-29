import type {
  IssueCreateRequest,
  IssueCreateResult,
  IssueRepositoryReadTarget,
} from '@shared/types/issue-page'
import type { IssueTemplate } from '@shared/types/issue-tracker'
import { useId, useState } from 'react'
import { SegmentedRadioGroup } from '@/shared/ui/SegmentedRadioGroup'
import {
  compileIssueFormBody,
  initialIssueFormValues,
  type IssueFormFieldValue,
  type IssueFormValues,
  parseCommaSeparatedList,
  parseHandleList,
  validateIssueForm,
} from '../lib/issue-template-form'
import {
  CREATE_ISSUE_BODY_MODES,
  CreateIssueBodySection,
  type CreateIssueBodyMode,
  CreateIssueFooter,
  CreateIssueMetaInputs,
  CreateIssueTemplateBanner,
  CreateIssueTitleField,
} from './CreateIssueEditorParts'

function buildCreateIssueRequest(input: {
  readonly target: IssueRepositoryReadTarget
  readonly template: IssueTemplate | null
  readonly title: string
  readonly body: string
  readonly formValues: IssueFormValues
  readonly labelsText: string
  readonly assigneesText: string
}) {
  const compiledBody =
    input.template?.kind === 'form'
      ? compileIssueFormBody(input.template.fields, input.formValues)
      : input.body
  const labels = parseCommaSeparatedList(input.labelsText)
  const assignees = parseHandleList(input.assigneesText)
  return {
    target: input.target,
    title: input.title.trim(),
    ...(compiledBody.trim() === '' ? {} : { body: compiledBody }),
    ...(labels.length === 0 ? {} : { labels }),
    ...(assignees.length === 0 ? {} : { assignees }),
  }
}

export interface IssueCreateSubmission {
  readonly create: (request: IssueCreateRequest) => Promise<IssueCreateResult>
  readonly pending: boolean
}

function CreateIssueModeHeader({
  isForm,
  mode,
  onSelect,
}: {
  readonly isForm: boolean
  readonly mode: CreateIssueBodyMode
  readonly onSelect: (next: CreateIssueBodyMode) => void
}) {
  return (
    <div className="flex items-center justify-between gap-2">
      <span className="text-xs font-medium text-text-primary">
        {isForm ? 'Form fields' : 'Description'}
      </span>
      <SegmentedRadioGroup
        label="Issue body mode"
        options={CREATE_ISSUE_BODY_MODES}
        value={mode}
        onSelect={onSelect}
      />
    </div>
  )
}

export function CreateIssueEditor({
  target,
  template,
  hasTemplates,
  submission,
  onChangeTemplate,
  onCancel,
  onCreated,
}: {
  readonly target: IssueRepositoryReadTarget
  readonly template: IssueTemplate | null
  readonly hasTemplates: boolean
  readonly submission: IssueCreateSubmission
  readonly onChangeTemplate: () => void
  readonly onCancel: () => void
  readonly onCreated: (url: string) => void
}) {
  const { create, pending } = submission
  const [title, setTitle] = useState(template?.title ?? '')
  const [body, setBody] = useState(template?.body ?? '')
  const [formValues, setFormValues] = useState<IssueFormValues>(() =>
    template?.kind === 'form' ? initialIssueFormValues(template.fields) : {},
  )
  const [labelsText, setLabelsText] = useState(() => template?.labels.join(', ') ?? '')
  const [assigneesText, setAssigneesText] = useState(() => template?.assignees.join(', ') ?? '')
  const [mode, setMode] = useState<CreateIssueBodyMode>('write')
  const [titleError, setTitleError] = useState<string | null>(null)
  const [fieldErrors, setFieldErrors] = useState<Readonly<Record<string, string>>>({})
  const [submitError, setSubmitError] = useState<string | null>(null)
  const ids = useId()
  const isForm = template?.kind === 'form'

  function updateField(id: string, next: IssueFormFieldValue) {
    setFormValues((prev) => ({ ...prev, [id]: next }))
    if (fieldErrors[id] === undefined) return
    setFieldErrors((prev) => {
      const copy = { ...prev }
      delete copy[id]
      return copy
    })
  }

  async function handleSubmit() {
    if (pending) return
    setSubmitError(null)
    const fields = isForm ? template.fields : []
    const check = validateIssueForm(title, fields, formValues)
    setTitleError(check.titleError)
    setFieldErrors(check.fieldErrors)
    if (!check.valid) {
      if (Object.keys(check.fieldErrors).length > 0 && mode !== 'write') {
        setMode('write')
      }
      return
    }

    const result = await create(
      buildCreateIssueRequest({
        target,
        template,
        title,
        body,
        formValues,
        labelsText,
        assigneesText,
      }),
    )
    if (result.status === 'done') {
      onCreated(result.issue.url)
      return
    }
    setSubmitError(result.message)
  }

  return (
    <form
      aria-label="Create issue form"
      noValidate
      className="flex flex-col gap-3.5"
      onSubmit={(event) => {
        event.preventDefault()
        void handleSubmit()
      }}
    >
      {hasTemplates ? (
        <CreateIssueTemplateBanner
          template={template}
          disabled={pending}
          onChangeTemplate={onChangeTemplate}
        />
      ) : null}
      <CreateIssueTitleField
        id={`${ids}-title`}
        title={title}
        error={titleError}
        pending={pending}
        onChange={(next) => {
          setTitle(next)
          if (titleError !== null) setTitleError(null)
        }}
      />
      <CreateIssueModeHeader isForm={isForm} mode={mode} onSelect={setMode} />
      <CreateIssueBodySection
        mode={mode}
        template={template}
        body={body}
        formValues={formValues}
        fieldErrors={fieldErrors}
        pending={pending}
        onBodyChange={setBody}
        onFieldChange={updateField}
      />
      <CreateIssueMetaInputs
        ids={ids}
        labelsText={labelsText}
        assigneesText={assigneesText}
        pending={pending}
        onLabelsChange={setLabelsText}
        onAssigneesChange={setAssigneesText}
      />
      <CreateIssueFooter submitError={submitError} pending={pending} onCancel={onCancel} />
    </form>
  )
}
