import { matchBy } from '@openwaggle/ts-match'
import type { IssueTemplateFormField } from '@shared/types/issue-tracker'
import { ISSUE_FILTER_MAX_LENGTH, normalizeIssueHandle, normalizeIssueLabel } from './issue-filters'

const MAX_CREATE_LIST_ITEMS = 100
const MIN_REPO_SEGMENTS = 2

export type IssueFormFieldValue = string | readonly string[] | readonly boolean[]
export type IssueFormValues = Readonly<Record<string, IssueFormFieldValue>>

export interface IssueFormValidation {
  readonly valid: boolean
  readonly titleError: string | null
  readonly fieldErrors: Readonly<Record<string, string>>
}

const NO_RESPONSE = '_No response_'

/** Builds initial field values from GitHub Issue Form field defaults. */
export function initialIssueFormValues(fields: readonly IssueTemplateFormField[]) {
  const values: Record<string, IssueFormFieldValue> = {}
  for (const field of fields) {
    if (field.kind === 'markdown') continue
    values[field.id] = matchBy(field, 'kind')
      .returnType<IssueFormFieldValue>()
      .with('input', 'textarea', (item) => item.value ?? '')
      .with('dropdown', (item) => {
        const defaultOption =
          item.defaultIndex === undefined ? undefined : item.options[item.defaultIndex]
        if (item.multiple) {
          return defaultOption === undefined ? [] : [defaultOption]
        }
        return defaultOption ?? ''
      })
      .with('checkboxes', (item) => item.options.map(() => false))
      .exhaustive()
  }
  const result: IssueFormValues = values
  return result
}

export function stringValueOf(value: IssueFormFieldValue | undefined) {
  return typeof value === 'string' ? value : ''
}

export function stringListValueOf(value: IssueFormFieldValue | undefined) {
  const empty: readonly string[] = []
  if (!Array.isArray(value)) return empty
  return value.filter((entry): entry is string => typeof entry === 'string')
}

export function booleanListValueOf(value: IssueFormFieldValue | undefined, length: number) {
  const checked = Array.isArray(value) ? value.map((entry) => entry === true) : []
  const result: readonly boolean[] = Array.from({ length }, (_, index) => checked[index] ?? false)
  return result
}

/** Validates title and every required Issue Form field, returning accessible per-field messages. */
export function validateIssueForm(
  title: string,
  fields: readonly IssueTemplateFormField[],
  values: IssueFormValues,
) {
  const titleError = title.trim() === '' ? 'Title is required.' : null
  const fieldErrors: Record<string, string> = {}

  for (const field of fields) {
    if (field.kind === 'markdown') continue
    const raw = values[field.id]
    const error = matchBy(field, 'kind')
      .returnType<string | null>()
      .with('input', 'textarea', (item) =>
        item.required && stringValueOf(raw).trim() === '' ? `${item.label} is required.` : null,
      )
      .with('dropdown', (item) => {
        if (!item.required) return null
        const missing = item.multiple
          ? stringListValueOf(raw).length === 0
          : stringValueOf(raw).trim() === ''
        return missing ? `Select an option for ${item.label}.` : null
      })
      .with('checkboxes', (item) => {
        const checks = booleanListValueOf(raw, item.options.length)
        const missingRequired = item.options.some(
          (option, index) => option.required && checks[index] !== true,
        )
        return missingRequired ? `Check all required items in ${item.label}.` : null
      })
      .exhaustive()
    if (error !== null) fieldErrors[field.id] = error
  }

  const result: IssueFormValidation = {
    valid: titleError === null && Object.keys(fieldErrors).length === 0,
    titleError,
    fieldErrors,
  }
  return result
}

/** Compiles filled GitHub Issue Form fields into structured GitHub-style Markdown sections. */
export function compileIssueFormBody(
  fields: readonly IssueTemplateFormField[],
  values: IssueFormValues,
) {
  const sections: string[] = []
  for (const field of fields) {
    if (field.kind === 'markdown') continue
    const raw = values[field.id]
    const content = matchBy(field, 'kind')
      .returnType<string>()
      .with('input', () => {
        const text = stringValueOf(raw).trim()
        return text === '' ? NO_RESPONSE : text
      })
      .with('textarea', (item) => {
        const text = stringValueOf(raw).trim()
        if (text === '') return NO_RESPONSE
        if (item.render !== undefined && item.render.trim() !== '') {
          const fence = text.includes('```') ? '~~~~' : '```'
          return `${fence}${item.render.trim()}\n${text}\n${fence}`
        }
        return text
      })
      .with('dropdown', (item) => {
        if (item.multiple) {
          const selected = stringListValueOf(raw)
          return selected.length === 0 ? NO_RESPONSE : selected.join(', ')
        }
        const selected = stringValueOf(raw).trim()
        return selected === '' ? NO_RESPONSE : selected
      })
      .with('checkboxes', (item) => {
        const checks = booleanListValueOf(raw, item.options.length)
        return item.options
          .map((option, index) => `- [${checks[index] === true ? 'x' : ' '}] ${option.label}`)
          .join('\n')
      })
      .exhaustive()
    sections.push(`### ${field.label}\n\n${content}`)
  }
  return sections.join('\n\n')
}

export function isValidIssueRepoSlug(value: string) {
  const trimmed = value.trim()
  if (trimmed === '' || trimmed.length > ISSUE_FILTER_MAX_LENGTH || /\s/u.test(trimmed)) {
    return false
  }
  const segments = trimmed.split('/')
  return segments.length >= MIN_REPO_SEGMENTS && segments.every((segment) => segment.length > 0)
}

export function parseLabelList(value: string) {
  const seen = new Set<string>()
  for (const entry of value.split(',')) {
    const normalized = normalizeIssueLabel(entry)
    if (normalized !== null) seen.add(normalized)
    if (seen.size >= MAX_CREATE_LIST_ITEMS) break
  }
  return [...seen]
}

export function parseHandleList(value: string) {
  const seen = new Set<string>()
  for (const entry of value.split(',')) {
    const normalized = normalizeIssueHandle(entry)
    if (normalized !== null) seen.add(normalized)
    if (seen.size >= MAX_CREATE_LIST_ITEMS) break
  }
  return [...seen]
}
