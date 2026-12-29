import { matchBy } from '@openwaggle/ts-match'
import type { IssueTemplateFormField } from '@shared/types/issue-tracker'
import { useId } from 'react'
import { MarkdownDocument } from '@/shared/ui/MarkdownDocument'
import { Textarea } from '@/shared/ui/Textarea'
import { TextInput } from '@/shared/ui/TextInput'
import {
  type IssueFormFieldValue,
  type IssueFormValues,
  stringValueOf,
} from '../lib/issue-template-form'
import { CheckboxesFormField, DropdownFormField, FormFieldError } from './IssueTemplateChoiceFields'

const TEXTAREA_ROWS = 4

function InputFormField({
  field,
  fieldId,
  error,
  value,
  disabled,
  onChange,
}: {
  readonly field: Extract<IssueTemplateFormField, { readonly kind: 'input' }>
  readonly fieldId: string
  readonly error: string | undefined
  readonly value: IssueFormFieldValue | undefined
  readonly disabled: boolean
  readonly onChange: (next: IssueFormFieldValue) => void
}) {
  const errorId = `${fieldId}-error`
  return (
    <div className="flex flex-col gap-1">
      <label htmlFor={fieldId} className="text-xs font-medium text-text-primary">
        {field.label}
        {field.required ? <span className="ml-0.5 text-error-text">*</span> : null}
      </label>
      {field.description ? <p className="text-xs text-text-tertiary">{field.description}</p> : null}
      <TextInput
        id={fieldId}
        inputSize="sm"
        placeholder={field.placeholder}
        value={stringValueOf(value)}
        readOnly={disabled}
        aria-required={field.required || undefined}
        aria-invalid={error !== undefined || undefined}
        aria-describedby={error === undefined ? undefined : errorId}
        onChange={(event) => onChange(event.target.value)}
      />
      <FormFieldError id={errorId} message={error} />
    </div>
  )
}

function TextareaFormField({
  field,
  fieldId,
  error,
  value,
  disabled,
  onChange,
}: {
  readonly field: Extract<IssueTemplateFormField, { readonly kind: 'textarea' }>
  readonly fieldId: string
  readonly error: string | undefined
  readonly value: IssueFormFieldValue | undefined
  readonly disabled: boolean
  readonly onChange: (next: IssueFormFieldValue) => void
}) {
  const errorId = `${fieldId}-error`
  return (
    <div className="flex flex-col gap-1">
      <div className="flex items-center justify-between gap-2">
        <label htmlFor={fieldId} className="text-xs font-medium text-text-primary">
          {field.label}
          {field.required ? <span className="ml-0.5 text-error-text">*</span> : null}
        </label>
        {field.render ? (
          <span className="rounded border border-border-light px-1.5 py-0.25 font-mono text-xs text-text-tertiary">
            {field.render}
          </span>
        ) : null}
      </div>
      {field.description ? <p className="text-xs text-text-tertiary">{field.description}</p> : null}
      <Textarea
        id={fieldId}
        rows={TEXTAREA_ROWS}
        scrollbar="visible"
        variant={field.render ? 'mono' : 'default'}
        placeholder={field.placeholder}
        value={stringValueOf(value)}
        readOnly={disabled}
        aria-required={field.required || undefined}
        aria-invalid={error !== undefined || undefined}
        aria-describedby={error === undefined ? undefined : errorId}
        onChange={(event) => onChange(event.target.value)}
      />
      <FormFieldError id={errorId} message={error} />
    </div>
  )
}

export function IssueTemplateFormFields({
  fields,
  values,
  errors,
  disabled,
  onChange,
}: {
  readonly fields: readonly IssueTemplateFormField[]
  readonly values: IssueFormValues
  readonly errors: Readonly<Record<string, string>>
  readonly disabled: boolean
  readonly onChange: (id: string, next: IssueFormFieldValue) => void
}) {
  const idPrefix = useId()

  return (
    <div className="flex flex-col gap-3.5">
      {fields.map((field) =>
        matchBy(field, 'kind')
          .with('markdown', (item) => (
            <div
              key={item.id ?? `markdown:${item.value}`}
              className="rounded-lg border border-border-light bg-bg-card px-3 py-2.5"
            >
              <MarkdownDocument className="max-w-none">{item.value}</MarkdownDocument>
            </div>
          ))
          .with('input', (item) => (
            <InputFormField
              key={item.id}
              field={item}
              fieldId={`${idPrefix}-${item.id}`}
              error={errors[item.id]}
              value={values[item.id]}
              disabled={disabled}
              onChange={(next) => onChange(item.id, next)}
            />
          ))
          .with('textarea', (item) => (
            <TextareaFormField
              key={item.id}
              field={item}
              fieldId={`${idPrefix}-${item.id}`}
              error={errors[item.id]}
              value={values[item.id]}
              disabled={disabled}
              onChange={(next) => onChange(item.id, next)}
            />
          ))
          .with('dropdown', (item) => (
            <DropdownFormField
              key={item.id}
              field={item}
              fieldId={`${idPrefix}-${item.id}`}
              error={errors[item.id]}
              value={values[item.id]}
              disabled={disabled}
              onChange={(next) => onChange(item.id, next)}
            />
          ))
          .with('checkboxes', (item) => (
            <CheckboxesFormField
              key={item.id}
              field={item}
              errorId={`${idPrefix}-${item.id}-error`}
              error={errors[item.id]}
              value={values[item.id]}
              disabled={disabled}
              onChange={(next) => onChange(item.id, next)}
            />
          ))
          .exhaustive(),
      )}
    </div>
  )
}
