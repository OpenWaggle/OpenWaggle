import type { IssueTemplate } from '@shared/types/issue-tracker'
import { Button } from '@/shared/ui/Button'
import { Textarea } from '@/shared/ui/Textarea'
import { TextInput } from '@/shared/ui/TextInput'
import {
  compileIssueFormBody,
  type IssueFormFieldValue,
  type IssueFormValues,
} from '../lib/issue-template-form'
import { IssueMarkdown } from './IssueMarkdown'
import { IssueTemplateFormFields } from './IssueTemplateFormFields'

const BODY_ROWS = 7
const MAX_TITLE_LENGTH = 1024
const MAX_BODY_LENGTH = 65_536

export const CREATE_ISSUE_BODY_MODES = [
  { value: 'write', label: 'Write' },
  { value: 'preview', label: 'Preview' },
] as const

export type CreateIssueBodyMode = (typeof CREATE_ISSUE_BODY_MODES)[number]['value']

export function CreateIssueTemplateBanner({
  template,
  disabled,
  onChangeTemplate,
}: {
  readonly template: IssueTemplate | null
  readonly disabled: boolean
  readonly onChangeTemplate: () => void
}) {
  return (
    <div className="flex items-center justify-between gap-2 rounded-md border border-border-light bg-bg-card px-3 py-1.5 text-xs">
      <span className="min-w-0 truncate text-text-secondary">
        {template === null ? 'Blank issue' : `Template: ${template.name}`}
      </span>
      <Button
        type="button"
        variant="link"
        size="none"
        disabled={disabled}
        className="text-xs"
        onClick={onChangeTemplate}
      >
        Change template
      </Button>
    </div>
  )
}

export function CreateIssueTitleField({
  id,
  title,
  error,
  pending,
  onChange,
}: {
  readonly id: string
  readonly title: string
  readonly error: string | null
  readonly pending: boolean
  readonly onChange: (next: string) => void
}) {
  const errorId = `${id}-error`
  return (
    <div className="flex flex-col gap-1">
      <label htmlFor={id} className="text-xs font-medium text-text-primary">
        Title<span className="ml-0.5 text-error-text">*</span>
      </label>
      <TextInput
        id={id}
        inputSize="sm"
        maxLength={MAX_TITLE_LENGTH}
        placeholder="Short summary of the issue"
        value={title}
        readOnly={pending}
        aria-required="true"
        aria-invalid={error !== null || undefined}
        aria-describedby={error === null ? undefined : errorId}
        onChange={(event) => onChange(event.target.value)}
      />
      {error === null ? null : (
        <p id={errorId} role="alert" className="text-xs text-error-text">
          {error}
        </p>
      )}
    </div>
  )
}

export function CreateIssueBodySection({
  mode,
  template,
  body,
  formValues,
  fieldErrors,
  pending,
  onBodyChange,
  onFieldChange,
}: {
  readonly mode: CreateIssueBodyMode
  readonly template: IssueTemplate | null
  readonly body: string
  readonly formValues: IssueFormValues
  readonly fieldErrors: Readonly<Record<string, string>>
  readonly pending: boolean
  readonly onBodyChange: (next: string) => void
  readonly onFieldChange: (id: string, next: IssueFormFieldValue) => void
}) {
  const isForm = template?.kind === 'form'
  if (mode === 'preview') {
    const previewMarkdown = isForm ? compileIssueFormBody(template.fields, formValues) : body
    return (
      <div className="min-h-32 rounded-lg border border-border bg-bg p-3">
        {previewMarkdown.trim() === '' ? (
          <p className="text-xs text-text-tertiary">Nothing to preview.</p>
        ) : (
          <IssueMarkdown className="max-w-none">{previewMarkdown}</IssueMarkdown>
        )}
      </div>
    )
  }
  if (isForm) {
    return (
      <IssueTemplateFormFields
        fields={template.fields}
        values={formValues}
        errors={fieldErrors}
        disabled={pending}
        onChange={onFieldChange}
      />
    )
  }
  return (
    <Textarea
      aria-label="Issue description"
      rows={BODY_ROWS}
      scrollbar="visible"
      maxLength={MAX_BODY_LENGTH}
      placeholder="Describe the issue in Markdown…"
      value={body}
      readOnly={pending}
      onChange={(event) => onBodyChange(event.target.value)}
    />
  )
}

export function CreateIssueMetaInputs({
  ids,
  labelsText,
  assigneesText,
  pending,
  onLabelsChange,
  onAssigneesChange,
}: {
  readonly ids: string
  readonly labelsText: string
  readonly assigneesText: string
  readonly pending: boolean
  readonly onLabelsChange: (next: string) => void
  readonly onAssigneesChange: (next: string) => void
}) {
  return (
    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
      <div className="flex flex-col gap-1">
        <label htmlFor={`${ids}-labels`} className="text-xs font-medium text-text-secondary">
          Labels (comma-separated)
        </label>
        <TextInput
          id={`${ids}-labels`}
          inputSize="sm"
          placeholder="bug, triage"
          value={labelsText}
          readOnly={pending}
          onChange={(event) => onLabelsChange(event.target.value)}
        />
      </div>
      <div className="flex flex-col gap-1">
        <label htmlFor={`${ids}-assignees`} className="text-xs font-medium text-text-secondary">
          Assignees (comma-separated)
        </label>
        <TextInput
          id={`${ids}-assignees`}
          inputSize="sm"
          placeholder="mona"
          value={assigneesText}
          readOnly={pending}
          onChange={(event) => onAssigneesChange(event.target.value)}
        />
      </div>
    </div>
  )
}

export function CreateIssueFooter({
  submitError,
  pending,
  onCancel,
}: {
  readonly submitError: string | null
  readonly pending: boolean
  readonly onCancel: () => void
}) {
  return (
    <>
      {submitError === null ? null : (
        <p role="alert" className="text-xs text-error-text">
          {submitError}
        </p>
      )}
      <div className="flex items-center justify-end gap-2 border-t border-border-light pt-3">
        <Button type="button" variant="ghost" size="sm" disabled={pending} onClick={onCancel}>
          Cancel
        </Button>
        <Button type="submit" variant="primary" size="sm" disabled={pending}>
          {pending ? 'Creating…' : 'Create issue'}
        </Button>
      </div>
    </>
  )
}
