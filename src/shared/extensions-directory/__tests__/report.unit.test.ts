import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import type { ExtensionDirectoryEntry } from '../contract'
import { EXTENSION_REPORT_TEMPLATE, extensionReportUrl } from '../report'

const ENTRY: ExtensionDirectoryEntry = {
  id: '@acme/kanban-flow',
  name: 'Kanban & Flow',
  description: null,
  author: 'acme',
  category: 'workflow',
  version: '1.2.0-beta.1+build',
  source: { kind: 'npm', packageName: '@acme/kanban-flow' },
  repository: 'https://github.com/acme/kanban?x=1#readme',
  stars: 3,
  monthlyDownloads: 10,
  updatedAt: '2026-12-01T00:00:00Z',
  publishedAt: '2026-01-01T00:00:00Z',
  label: null,
}

const TEMPLATE = fs.readFileSync(
  path.join(process.cwd(), '.github/ISSUE_TEMPLATE', EXTENSION_REPORT_TEMPLATE),
  'utf8',
)

describe('extensionReportUrl', () => {
  it('opens the report form with the title and fields filled in, each URL-encoded', () => {
    expect(extensionReportUrl(ENTRY)).toBe(
      'https://github.com/OpenWaggle/OpenWaggle/issues/new?template=extension-report.yml' +
        '&title=%5BExtension%20report%5D%20Kanban%20%26%20Flow' +
        '&extension-id=%40acme%2Fkanban-flow' +
        '&repository=https%3A%2F%2Fgithub.com%2Facme%2Fkanban%3Fx%3D1%23readme' +
        '&version=1.2.0-beta.1%2Bbuild',
    )
  })

  it('reads back the entry through the query', () => {
    const query = new URL(extensionReportUrl(ENTRY)).searchParams
    expect(Object.fromEntries(query)).toEqual({
      template: 'extension-report.yml',
      title: '[Extension report] Kanban & Flow',
      'extension-id': '@acme/kanban-flow',
      repository: 'https://github.com/acme/kanban?x=1#readme',
      version: '1.2.0-beta.1+build',
    })
  })

  // The address fills fields by id, so the form must keep them.
  it('fills only fields the issue form has, under its title prefix', () => {
    const query = new URL(extensionReportUrl(ENTRY)).searchParams
    for (const name of query.keys()) {
      if (name === 'template' || name === 'title') continue
      expect(TEMPLATE).toMatch(new RegExp(`^\\s+id: ${name}$`, 'mu'))
    }
    expect(TEMPLATE).toMatch(/^title: "\[Extension report\] "$/mu)
    expect(TEMPLATE).toMatch(/^\s+id: what-happened$/mu)
    expect(TEMPLATE).toContain('https://github.com/OpenWaggle/OpenWaggle/security/advisories/new')
  })
})
