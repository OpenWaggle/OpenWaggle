import { match } from '@openwaggle/ts-match'
import { IssuesPageBody } from '@/features/issues/components'
import { PullRequestsPageBody } from '@/features/pull-requests/components'
import { ScheduledTasksPage } from '@/features/scheduled-tasks/components'
import { SkillsPanel } from '@/features/skills/components'
import { UsageCostPageView } from '@/features/usage-cost/components'
import type { SidebarPageId } from '@/shared/lib/sidebar-pages'
import { AgentsSettingsSection } from './sections/AgentsSettingsSection'
import { ArchivedSection } from './sections/ArchivedSection'
import { ExtensionsSection } from './sections/ExtensionsSection'
import { McpSection } from './sections/McpSection'
import { MemorySection } from './sections/MemorySection'
import { WaggleSection } from './sections/WaggleSection'

/**
 * The body of each Sidebar page (ADR 0093). The page route loads it with `lazy()` through this
 * feature's index, as the Settings route loads `AppSettingsView`, so no page reaches the startup
 * graph and the pages share their lazy chunks with Settings. Six were Settings tabs and keep their
 * sections here.
 */
export function SidebarPageContent({ page }: { readonly page: SidebarPageId }) {
  return match(page)
    .with('pull-requests', () => <PullRequestsPageBody />)
    .with('issues', () => <IssuesPageBody />)
    .with('scheduled', () => <ScheduledTasksPage />)
    .with('memory', () => <MemorySection />)
    .with('usage', () => <UsageCostPageView />)
    .with('archived', () => <ArchivedSection />)
    .with('skills', () => <SkillsPanel />)
    .with('agents', () => <AgentsSettingsSection />)
    .with('extensions', () => <ExtensionsSection />)
    .with('mcp', () => <McpSection />)
    .with('waggle', () => <WaggleSection />)
    .exhaustive()
}
