import type { IssueHostList } from '@shared/types/issue-page'
import type { IssueTemplateFormField } from '@shared/types/issue-tracker'
import { describe, expect, it } from 'vitest'
import {
  NO_ISSUE_FILTERS,
  normalizeIssueHandle,
  normalizeIssueLabel,
  offersIssueFilter,
  toHostIssueFilters,
} from '../issue-filters'
import { creatableProjects } from '../issue-list-model'
import { httpsUrlOrNull } from '../issue-presentation'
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
  parseHandleList,
  validateIssueForm,
} from '../issue-template-form'
import { MAX_ISSUE_SAVED_VIEWS, useIssueSavedViewsStore } from '../../state/issue-saved-views-store'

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

  it('parses and deduplicates comma-separated lists and sanitizes handles and labels', () => {
    expect(parseCommaSeparatedList(' bug , triage, bug ,  ')).toEqual(['bug', 'triage'])
    expect(
      parseHandleList(' @mona , @@alex , mona , bad user , -invalid , dependabot[bot] '),
    ).toEqual(['mona', 'alex', 'dependabot[bot]'])
    expect(normalizeIssueHandle('  @mona ')).toBe('mona')
    expect(normalizeIssueHandle('@@@')).toBeNull()
    expect(normalizeIssueHandle('mona octocat')).toBeNull()
    expect(normalizeIssueHandle('!invalid')).toBeNull()
    expect(normalizeIssueLabel('  "bug"\t\n ')).toBe('bug')
    expect(normalizeIssueLabel('""')).toBeNull()
    expect(
      toHostIssueFilters({
        ...NO_ISSUE_FILTERS,
        label: 'priority:"high"',
        author: '@mona',
        assignee: '@@alex',
      }),
    ).toEqual({ labels: ['priority:high'], author: 'mona', assignee: 'alex' })
  })

  it('deduplicates creatable projects sharing tracker, host, and repository', () => {
    const projects = creatableProjects({
      hosts: [],
      projects: [
        {
          projectPath: '/work/a',
          tracker: 'github',
          host: 'github.com',
          repository: 'acme/widgets',
          canCreate: true,
        },
        {
          projectPath: '/work/b',
          tracker: 'github',
          host: 'github.com',
          repository: 'acme/widgets',
          canCreate: true,
        },
      ],
    })
    expect(projects).toHaveLength(1)
    expect(projects[0]?.projectPath).toBe('/work/a')
  })

  it('validates strict https URLs without credentials', () => {
    expect(httpsUrlOrNull('https://github.com/acme/widgets/issues/1')).toBe(
      'https://github.com/acme/widgets/issues/1',
    )
    expect(httpsUrlOrNull('http://github.com/acme/widgets/issues/1')).toBeNull()
    expect(httpsUrlOrNull('javascript:alert(1)')).toBeNull()
    expect(httpsUrlOrNull('https://user:pass@github.com/acme/widgets/issues/1')).toBeNull()
    expect(httpsUrlOrNull('https://user@github.com/acme/widgets/issues/1')).toBeNull()
    expect(httpsUrlOrNull('not-a-url')).toBeNull()
  })

  it('normalizes names and caps hydrated saved views at MAX_ISSUE_SAVED_VIEWS', async () => {
    const rawViews = Array.from({ length: MAX_ISSUE_SAVED_VIEWS + 5 }, (_, idx) => ({
      id: `v-${String(idx)}`,
      name: idx === 0 ? '   ' : `  View ${String(idx)}  `,
      query: { view: 'assigned' as const, state: 'open' as const },
    }))
    const storage = useIssueSavedViewsStore.persist.getOptions().storage
    await storage?.setItem('openwaggle:issue-saved-views:v1', {
      state: { views: rawViews },
      version: 1,
    })
    await useIssueSavedViewsStore.persist.rehydrate()
    const views = useIssueSavedViewsStore.getState().views
    expect(views).toHaveLength(MAX_ISSUE_SAVED_VIEWS)
    expect(views[0]?.name).toBe('View 1')
    await storage?.removeItem('openwaggle:issue-saved-views:v1')
    useIssueSavedViewsStore.setState({ views: [] })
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
