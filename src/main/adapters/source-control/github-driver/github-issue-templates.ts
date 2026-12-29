import type {
  IssueContactLink,
  IssueTemplate,
  IssueTemplateFormField,
} from '@shared/types/issue-tracker'
import { httpsLink } from '../change-request-driver-support'
import {
  type CheckboxOption,
  indentOf,
  parseFormBodyItems,
  parseSimpleYamlMap,
  parseStringList,
  type RawFormItem,
  unquote,
} from './github-issue-template-yaml'

const FRONTMATTER_BODY_GROUP = 2
const CONFIG_VALUE_GROUP = 2

function asString(value: string | string[] | undefined) {
  return typeof value === 'string' ? value : ''
}

function attrStr(item: RawFormItem, key: string) {
  const val = item.attributes.get(key)
  return typeof val === 'string' && val.length > 0 ? val : undefined
}

/** Parse a GitHub Markdown issue template (`.github/ISSUE_TEMPLATE/*.md` or legacy `ISSUE_TEMPLATE.md`). */
export function parseGithubMarkdownTemplate(id: string, raw: string) {
  const normalized = raw.replace(/\r\n/gu, '\n')
  const match = /^---\n([\s\S]*?)\n---\n?([\s\S]*)$/u.exec(normalized)
  if (match === null) {
    const plain: IssueTemplate = {
      id,
      name: id.replace(/\.(md|markdown)$/iu, ''),
      description: '',
      title: '',
      body: normalized.trim(),
      labels: [],
      assignees: [],
      kind: 'markdown',
      fields: [],
    }
    return plain
  }
  const frontmatter = parseSimpleYamlMap(match[1] ?? '')
  const parsed: IssueTemplate = {
    id,
    name: asString(frontmatter.get('name')) || id.replace(/\.(md|markdown)$/iu, ''),
    description: asString(frontmatter.get('about')) || asString(frontmatter.get('description')),
    title: asString(frontmatter.get('title')),
    body: (match[FRONTMATTER_BODY_GROUP] ?? '').trim(),
    labels: parseStringList(frontmatter.get('labels')),
    assignees: parseStringList(frontmatter.get('assignees')),
    kind: 'markdown',
    fields: [],
  }
  return parsed
}

function buildTextField(item: RawFormItem, id: string, kind: 'input' | 'textarea') {
  const description = attrStr(item, 'description')
  const placeholder = attrStr(item, 'placeholder')
  const value = attrStr(item, 'value')
  const base = {
    id,
    label: attrStr(item, 'label') ?? '',
    ...(description === undefined ? {} : { description }),
    ...(placeholder === undefined ? {} : { placeholder }),
    ...(value === undefined ? {} : { value }),
    required: item.required,
  }
  if (kind === 'input') return { kind: 'input' as const, ...base }
  const render = attrStr(item, 'render')
  return { kind: 'textarea' as const, ...base, ...(render === undefined ? {} : { render }) }
}

function buildDropdownField(item: RawFormItem, id: string) {
  const rawOptions = item.attributes.get('options')
  const options = Array.isArray(rawOptions)
    ? rawOptions.filter((entry): entry is string => typeof entry === 'string')
    : []
  const description = attrStr(item, 'description')
  const defaultRaw = attrStr(item, 'default')
  const defaultIndex =
    defaultRaw !== undefined && /^\d+$/u.test(defaultRaw) ? Number(defaultRaw) : undefined
  return {
    kind: 'dropdown' as const,
    id,
    label: attrStr(item, 'label') ?? '',
    ...(description === undefined ? {} : { description }),
    options,
    ...(defaultIndex === undefined ? {} : { defaultIndex }),
    multiple: attrStr(item, 'multiple') === 'true',
    required: item.required,
  }
}

function buildCheckboxesField(item: RawFormItem, id: string) {
  const rawOptions = item.attributes.get('options')
  const options = Array.isArray(rawOptions)
    ? rawOptions.filter(
        (entry): entry is CheckboxOption => typeof entry === 'object' && 'label' in entry,
      )
    : []
  const description = attrStr(item, 'description')
  return {
    kind: 'checkboxes' as const,
    id,
    label: attrStr(item, 'label') ?? '',
    ...(description === undefined ? {} : { description }),
    options,
  }
}

function toFormField(item: RawFormItem, index: number) {
  const id = item.id || `field-${index + 1}`
  if (item.type === 'markdown') {
    const field: IssueTemplateFormField = {
      kind: 'markdown',
      ...(item.id ? { id: item.id } : {}),
      value: attrStr(item, 'value') ?? '',
    }
    return field
  }
  if (item.type === 'input') return buildTextField(item, id, 'input')
  if (item.type === 'textarea') return buildTextField(item, id, 'textarea')
  if (item.type === 'dropdown') return buildDropdownField(item, id)
  if (item.type === 'checkboxes') return buildCheckboxesField(item, id)
  return null
}

/** Parse a GitHub YAML issue form template (`.github/ISSUE_TEMPLATE/*.yml`). */
export function parseGithubYamlFormTemplate(id: string, raw: string) {
  const lines = raw.replace(/\r\n/gu, '\n').split('\n')
  const bodyLineIndex = lines.findIndex((line) => /^body:\s*$/u.test(line))
  const headerText = (bodyLineIndex === -1 ? lines : lines.slice(0, bodyLineIndex)).join('\n')
  const header = parseSimpleYamlMap(headerText)
  const fields: readonly IssueTemplateFormField[] =
    bodyLineIndex === -1
      ? []
      : parseFormBodyItems(lines, bodyLineIndex + 1).flatMap((item, index) => {
          const field = toFormField(item, index)
          return field === null ? [] : [field]
        })
  const template: IssueTemplate = {
    id,
    name: asString(header.get('name')) || id.replace(/\.(ya?ml)$/iu, ''),
    description: asString(header.get('description')),
    title: asString(header.get('title')),
    body: '',
    labels: parseStringList(header.get('labels')),
    assignees: parseStringList(header.get('assignees')),
    kind: 'form',
    fields,
  }
  return template
}

function assignContactField(
  target: { name: string; url: string; about: string },
  key: string | undefined,
  value: string,
) {
  if (key === 'name' || key === 'url' || key === 'about') target[key] = unquote(value)
}

function filterSafeContactLinks(links: readonly IssueContactLink[]) {
  const safe: IssueContactLink[] = []
  for (const link of links) {
    const safeUrl = httpsLink(link.url)
    if (link.name.length > 0 && safeUrl !== null) {
      safe.push({ name: link.name, url: safeUrl, about: link.about })
    }
  }
  return safe
}

/** Parse `.github/ISSUE_TEMPLATE/config.yml`. */
export function parseGithubTemplateConfig(raw: string) {
  const lines = raw.replace(/\r\n/gu, '\n').split('\n')
  let blankIssuesEnabled = true
  const contactLinks: IssueContactLink[] = []
  let inLinks = false
  let current: { name: string; url: string; about: string } | null = null

  for (const line of lines) {
    const trimmed = line.trim()
    if (trimmed === '' || trimmed.startsWith('#')) continue
    const blankMatch = /^blank_issues_enabled:\s*(true|false)\s*$/u.exec(trimmed)
    if (blankMatch !== null) {
      blankIssuesEnabled = blankMatch[1] === 'true'
      continue
    }
    if (/^contact_links:\s*$/u.test(trimmed)) {
      inLinks = true
      continue
    }
    if (!inLinks) continue
    if (indentOf(line) === 0 && !trimmed.startsWith('-')) {
      inLinks = false
      continue
    }
    const itemStart = /^\s*-\s+(name|url|about):\s*(.*)$/u.exec(line)
    if (itemStart !== null) {
      current = { name: '', url: '', about: '' }
      contactLinks.push(current)
      assignContactField(current, itemStart[1], itemStart[CONFIG_VALUE_GROUP] ?? '')
      continue
    }
    const field = /^\s*(name|url|about):\s*(.*)$/u.exec(line)
    if (field !== null && current !== null) {
      assignContactField(current, field[1], field[CONFIG_VALUE_GROUP] ?? '')
    }
  }

  return {
    blankIssuesEnabled,
    contactLinks: filterSafeContactLinks(contactLinks),
  }
}
