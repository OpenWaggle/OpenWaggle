import { match } from '@diegogbrisa/ts-match'
import {
  AgentsSettingsSection,
  ArchivedSection,
  ExtensionsSection,
  McpSection,
  MemorySection,
  WaggleSection,
} from '@/features/settings/components'
import { ScheduledTasksPage } from '@/features/scheduled-tasks/components'
import { SkillsPanel } from '@/features/skills/components'
import { UsageCostPageView } from '@/features/usage-cost/components'
import type { SidebarPageId } from '@/shared/lib/sidebar-pages'

/**
 * The body of each Sidebar page (ADR 0091). The page route loads this module with `lazy()`, so no
 * page reaches the startup graph. Six were Settings tabs and keep their sections in the Settings
 * feature.
 */
export function SidebarPageContent({ page }: { readonly page: SidebarPageId }) {
  return match(page)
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
