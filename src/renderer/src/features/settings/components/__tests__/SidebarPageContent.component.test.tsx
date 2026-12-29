import { render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { SIDEBAR_PAGE_IDS } from '@/shared/lib/sidebar-pages'
import { SidebarPageContent } from '../SidebarPageContent'

/*
 * Which body each Sidebar page shows (ADR 0093). The bodies have their own tests; here a stand-in
 * names the one that rendered.
 */
function body(name: string) {
  return () => <section aria-label="Page body">{name}</section>
}

vi.mock('../sections/AgentsSettingsSection', () => ({ AgentsSettingsSection: body('agents') }))
vi.mock('../sections/ArchivedSection', () => ({ ArchivedSection: body('archived') }))
vi.mock('../sections/ExtensionsSection', () => ({ ExtensionsSection: body('extensions') }))
vi.mock('../sections/McpSection', () => ({ McpSection: body('mcp') }))
vi.mock('../sections/MemorySection', () => ({ MemorySection: body('memory') }))
vi.mock('../sections/WaggleSection', () => ({ WaggleSection: body('waggle') }))
vi.mock('@/features/issues/components', () => ({
  IssuesPageBody: body('issues'),
}))
vi.mock('@/features/pull-requests/components', () => ({
  PullRequestsPageBody: body('pull-requests'),
}))
vi.mock('@/features/scheduled-tasks/components', () => ({ ScheduledTasksPage: body('scheduled') }))
vi.mock('@/features/skills/components', () => ({ SkillsPanel: body('skills') }))
vi.mock('@/features/usage-cost/components', () => ({ UsageCostPageView: body('usage') }))

describe('SidebarPageContent', () => {
  it.each(SIDEBAR_PAGE_IDS)('shows the %s page its own body', (page) => {
    render(<SidebarPageContent page={page} />)

    expect(screen.getByRole('region', { name: 'Page body' })).toHaveTextContent(page)
  })
})
