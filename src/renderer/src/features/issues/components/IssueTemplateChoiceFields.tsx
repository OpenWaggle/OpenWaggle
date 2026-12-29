import type { IssueTemplateFormField } from '@shared/types/issue-tracker'
import { Checkbox } from '@/shared/ui/Checkbox'
import { Select } from '@/shared/ui/Select'
import {
  booleanListValueOf,
  type IssueFormFieldValue,
  stringListValueOf,
  stringValueOf,
} from '../lib/issue-template-form'

export function FormFieldError({
  id,
  message,
}: {
  readonly id: string
  readonly message: string | undefined
}) {
  if (message === undefined) return null
  return (
    <p id={id} role="alert" className="text-xs text-error-text">
      {message}
    </p>
  )
}

export function DropdownFormField({
  field,
  fieldId,
  error,
  value,
  disabled,
  onChange,
}: {
  readonly field: Extract<IssueTemplateFormField, { readonly kind: 'dropdown' }>
  readonly fieldId: string
  readonly error: string | undefined
  readonly value: IssueFormFieldValue | undefined
  readonly disabled: boolean
  readonly onChange: (next: IssueFormFieldValue) => void
}) {
  const errorId = `${fieldId}-error`
  if (field.multiple) {
    const selected = new Set(stringListValueOf(value))
    return (
      <fieldset
        aria-invalid={error !== undefined || undefined}
        aria-describedby={error === undefined ? undefined : errorId}
        className="flex flex-col gap-1.5"
      >
        <legend className="text-xs font-medium text-text-primary">
          {field.label}
          {field.required ? <span className="ml-0.5 text-error-text">*</span> : null}
        </legend>
        {field.description ? (
          <p className="text-xs text-text-tertiary">{field.description}</p>
        ) : null}
        <div className="flex flex-col gap-1.5 rounded-lg border border-border bg-bg p-2.5">
          {field.options.map((option) => {
            const checked = selected.has(option)
            return (
              <Checkbox
                key={option}
                label={option}
                checked={checked}
                disabled={disabled}
                onChange={() => {
                  const next = new Set(selected)
                  if (checked) next.delete(option)
                  else next.add(option)
                  onChange(field.options.filter((item) => next.has(item)))
                }}
              />
            )
          })}
        </div>
        <FormFieldError id={errorId} message={error} />
      </fieldset>
    )
  }

  return (
    <div className="flex flex-col gap-1">
      <label htmlFor={fieldId} className="text-xs font-medium text-text-primary">
        {field.label}
        {field.required ? <span className="ml-0.5 text-error-text">*</span> : null}
      </label>
      {field.description ? <p className="text-xs text-text-tertiary">{field.description}</p> : null}
      <Select
        id={fieldId}
        value={stringValueOf(value)}
        disabled={disabled}
        aria-required={field.required || undefined}
        aria-invalid={error !== undefined || undefined}
        aria-describedby={error === undefined ? undefined : errorId}
        onChange={(event) => onChange(event.target.value)}
      >
        <option value="">Select an option…</option>
        {field.options.map((option) => (
          <option key={option} value={option}>
            {option}
          </option>
        ))}
      </Select>
      <FormFieldError id={errorId} message={error} />
    </div>
  )
}

export function CheckboxesFormField({
  field,
  errorId,
  error,
  value,
  disabled,
  onChange,
}: {
  readonly field: Extract<IssueTemplateFormField, { readonly kind: 'checkboxes' }>
  readonly errorId: string
  readonly error: string | undefined
  readonly value: IssueFormFieldValue | undefined
  readonly disabled: boolean
  readonly onChange: (next: IssueFormFieldValue) => void
}) {
  const checks = booleanListValueOf(value, field.options.length)
  return (
    <fieldset
      aria-invalid={error !== undefined || undefined}
      aria-describedby={error === undefined ? undefined : errorId}
      className="flex flex-col gap-1.5"
    >
      <legend className="text-xs font-medium text-text-primary">{field.label}</legend>
      {field.description ? <p className="text-xs text-text-tertiary">{field.description}</p> : null}
      <div className="flex flex-col gap-1.5 rounded-lg border border-border bg-bg p-2.5">
        {field.options.map((option, optIndex) => (
          <Checkbox
            key={`${field.id}-${String(optIndex)}`}
            label={
              <span>
                {option.label}
                {option.required ? <span className="ml-0.5 text-error-text">*</span> : null}
              </span>
            }
            checked={checks[optIndex] === true}
            disabled={disabled}
            onChange={() => {
              const next = checks.map((entry, idx) => (idx === optIndex ? !entry : entry))
              onChange(next)
            }}
          />
        ))}
      </div>
      <FormFieldError id={errorId} message={error} />
    </fieldset>
  )
}
