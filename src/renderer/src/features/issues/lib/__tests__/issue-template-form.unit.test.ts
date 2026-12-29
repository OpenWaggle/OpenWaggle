import type { IssueHostList } from '@shared/types/issue-page'
import type { IssueTemplateFormField } from '@shared/types/issue-tracker'
import { describe, expect, it } from 'vitest'
import { NO_ISSUE_FILTERS, offersIssueFilter } from '../issue-filters'
import {
  buildIssueSavedViewQuery,
  openIssueSavedView,
  sameIssueSavedView,
  suggestedIssueViewName,
} from '../issue-saved-views'
import {
  compileIssueFormBody,
  initialIssueFormValues,
  parseCommaSeparatedList,
  validateIssueForm,
} from '../issue-template-form'

const BUG_FORM_FIELDS: readonly IssueTemplateFormField[] = [
  { kind: 'markdown', id: 'intro', value: 'Thanks for reporting a bug!' },
  {
    kind: 'input',
    id: 'version',
    label: 'Version',
    value: '1.2.0',
    required: true,
  },
  {
    kind: 'textarea',
    id: 'logs',
    label: 'Relevant log output',
    render: 'shell',
    required: false,
  },
  {
    kind: 'dropdown',
    id: 'os',
    label: 'Operating system',
    options: ['macOS', 'Linux', 'Windows'],
    defaultIndex: 0,
    multiple: false,
    required: true,
  },
  {
    kind: 'dropdown',
    id: 'browsers',
    label: 'Browsers',
    options: ['Chromium', 'Firefox', 'Safari'],
    multiple: true,
    required: true,
  },
  {
    kind: 'checkboxes',
    id: 'checks',
    label: 'Checklist',
    options: [
      { label: 'I searched existing issues', required: true },
      { label: 'I can provide a repro repo', required: false },
    ],
  },
]

describe('issue template form helpers', () => {
  it('populates initial values from field defaults', () => {
    expect(initialIssueFormValues(BUG_FORM_FIELDS)).toEqual({
      version: '1.2.0',
      logs: '',
      os: 'macOS',
      browsers: [],
      checks: [false, false],
    })
  })

  it('validates title, required inputs, dropdowns, and required checkboxes', () => {
    const initial = initialIssueFormValues(BUG_FORM_FIELDS)
    const missing = validateIssueForm('   ', BUG_FORM_FIELDS, {
      ...initial,
      version: '',
      os: '',
    })

    expect(missing.valid).toBe(false)
    expect(missing.titleError).toBe('Title is required.')
    expect(missing.fieldErrors).toEqual({
      version: 'Version is required.',
      os: 'Select an option for Operating system.',
      browsers: 'Select an option for Browsers.',
      checks: 'Check all required items in Checklist.',
    })

    const valid = validateIssueForm('Crash on startup', BUG_FORM_FIELDS, {
      ...initial,
      browsers: ['Chromium', 'Safari'],
      checks: [true, false],
    })
    expect(valid).toEqual({ valid: true, titleError: null, fieldErrors: {} })
  })

  it('compiles GitHub Issue Form fields into structured Markdown', () => {
    const markdown = compileIssueFormBody(BUG_FORM_FIELDS, {
      version: '1.2.0',
      logs: 'Error: boom\n  at main.ts:4',
      os: 'Linux',
      browsers: ['Chromium', 'Firefox'],
      checks: [true, false],
    })

    expect(markdown).toBe(
      [
        '### Version\n\n1.2.0',
        '### Relevant log output\n\n```shell\nError: boom\n  at main.ts:4\n```',
        '### Operating system\n\nLinux',
        '### Browsers\n\nChromium, Firefox',
        '### Checklist\n\n- [x] I searched existing issues\n- [ ] I can provide a repro repo',
      ].join('\n\n'),
    )
  })

  it('uses _No response_ for blank optional fields and tilde fences when logs contain backticks', () => {
    const markdown = compileIssueFormBody(
      [
        { kind: 'input', id: 'optional', label: 'Optional', required: false },
        { kind: 'textarea', id: 'snippet', label: 'Snippet', render: 'md', required: false },
      ],
      { optional: '   ', snippet: '```ts\nconst x = 1\n```' },
    )

    expect(markdown).toBe(
      [
        '### Optional\n\n_No response_',
        '### Snippet\n\n~~~~md\n```ts\nconst x = 1\n```\n~~~~',
      ].join('\n\n'),
    )
  })

  it('parses and deduplicates comma-separated lists', () => {
    expect(parseCommaSeparatedList(' bug , triage, bug ,  ')).toEqual(['bug', 'triage'])
  })
})

describe('issue filters and saved views', () => {
  it('hides filters unsupported by connected host capabilities', () => {
    const limitedHost: IssueHostList = {
      tracker: 'gitlab',
      host: 'gitlab.example.test',
      scope: 'host',
      capabilities: {
        listStates: ['open', 'closed'],
        hostWideList: true,
        hostListFilters: ['repositories', 'search'],
        labels: false,
        assignees: false,
        create: true,
        templates: true,
      },
      outcome: { ok: true, value: { items: [], nextCursor: null } },
    }

    expect(offersIssueFilter('repository', [limitedHost])).toBe(true)
    expect(offersIssueFilter('search', [limitedHost])).toBe(true)
    expect(offersIssueFilter('label', [limitedHost])).toBe(false)
    expect(offersIssueFilter('assignee', [limitedHost])).toBe(false)
    expect(offersIssueFilter('author', [limitedHost])).toBe(false)
  })

  it('round-trips saved views and builds readable default names', () => {
    const choice = {
      ...NO_ISSUE_FILTERS,
      host: 'gitlab.example.test',
      label: 'bug',
      assignee: 'mona',
    }
    const saved = buildIssueSavedViewQuery('authored', 'closed', choice)
    const opened = openIssueSavedView(saved)

    expect(opened).toEqual({ view: 'authored', state: 'closed', choice })
    expect(sameIssueSavedView(saved, buildIssueSavedViewQuery('authored', 'closed', choice))).toBe(
      true,
    )
    expect(suggestedIssueViewName('authored', 'closed', choice)).toBe(
      'Created · Closed · gitlab.example.test · bug · mona',
    )
  })
})
