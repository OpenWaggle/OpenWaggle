import { isChatSession } from '@shared/domain/chat-session'
import type { SessionDetail } from '@shared/types/session'
import type { ReactNode } from 'react'
import { WorkspacePreparationStatus } from '@/features/project-actions/components'
import { ActionRunsSummarySection } from './ActionRunsSummarySection'
import { ExtensionSessionSummarySections } from './ExtensionSessionSummarySections'
import { HiveSummarySection } from './HiveSummarySection'
import { ScheduledSummarySection } from './ScheduledSummarySection'
import { SessionResourcesCatalogFailure } from './SessionResourcesCatalogFailure'
import type { SessionSummaryPanelSection } from './SessionSummaryExpandedPanel'
import { LinkedChangeRequestsSection } from './LinkedChangeRequestsSection'
import { WorkspaceSummarySection, ResourceSummarySection } from './SessionSummarySections'
import type { SessionSummaryHubInput } from './session-summary-hub-types'
import { UsageSummarySection } from './UsageSummarySection'
import type { SessionSummaryHubController } from './use-session-summary-hub-controller'

const SESSION_SUMMARY_SECTION_IDENTITIES = [
  { id: 'workspace', label: 'Workspace' },
  { id: 'change-requests', label: 'Change requests' },
  { id: 'actions', label: 'Actions' },
  { id: 'scheduled', label: 'Scheduled' },
  { id: 'usage', label: 'Usage' },
  { id: 'preparation', label: 'Workspace setup' },
  { id: 'extensions-context', label: 'Extension context' },
  { id: 'hive', label: 'Hive' },
  { id: 'extensions-coordination', label: 'Extension coordination' },
  { id: 'resource-catalog', label: 'Resource catalog' },
  { id: 'outputs', label: 'Outputs' },
  { id: 'sources', label: 'Sources' },
  { id: 'extensions-details', label: 'Extension details' },
] as const satisfies readonly Omit<SessionSummaryPanelSection, 'content'>[]

export const SESSION_SUMMARY_SECTION_ORDER = Object.freeze(
  SESSION_SUMMARY_SECTION_IDENTITIES.map((section) => section.id),
)

type SessionSummarySectionId = (typeof SESSION_SUMMARY_SECTION_IDENTITIES)[number]['id']
type SessionSummarySectionContent = Readonly<Record<SessionSummarySectionId, ReactNode>>

interface SessionSummarySectionContext {
  readonly input: SessionSummaryHubInput
  readonly session: SessionDetail
  readonly controller: SessionSummaryHubController
}

function extensionSection(
  context: SessionSummarySectionContext,
  placement: 'context' | 'coordination' | 'details',
) {
  const { input, controller } = context
  return (
    <ExtensionSessionSummarySections
      registry={input.extensionRegistry}
      projectPaths={input.extensionProjectPaths}
      sessionId={controller.sessionId}
      messageCount={input.messageCount}
      placement={placement}
      resources={controller.resources.all}
      onOpenResources={input.onOpenResources}
      {...(input.onOpenExtensionSidePanel === undefined
        ? {}
        : { onOpenSidePanel: input.onOpenExtensionSidePanel })}
    />
  )
}

function composeSections(content: SessionSummarySectionContent) {
  return SESSION_SUMMARY_SECTION_IDENTITIES.map((section) => ({
    ...section,
    content: content[section.id],
  })) satisfies readonly SessionSummaryPanelSection[]
}

export function createSessionSummaryPanelSections(context: SessionSummarySectionContext) {
  const { input, session, controller } = context
  const { disclosures, git, resources } = controller

  return composeSections({
    preparation: session.projectPath ? (
      <WorkspacePreparationStatus
        key={session.id}
        scope={{ projectPath: session.projectPath, sessionId: session.id }}
        surface="summary"
        worktree={Boolean(session.worktreePath)}
      />
    ) : null,
    actions: <ActionRunsSummarySection sessionId={session.id} projectPath={session.projectPath} />,
    scheduled: (
      <ScheduledSummarySection sessionId={String(session.id)} chat={isChatSession(session)} />
    ),
    usage: <UsageSummarySection model={session.executionModel} />,
    workspace: (
      <WorkspaceSummarySection
        input={{
          ...git.workspace,
          expanded: disclosures.workspace.expanded,
          onExpandedChange: disclosures.workspace.setExpanded,
        }}
      />
    ),
    'change-requests': (
      <LinkedChangeRequestsSection
        sessionId={session.id}
        branchRequestUrl={git.workspace.vcsStatus?.changeRequest?.url ?? null}
        remote={git.workspace.vcsStatus?.sourceControlProvider ?? null}
        expanded={disclosures.changeRequests.expanded}
        onExpandedChange={disclosures.changeRequests.setExpanded}
        opener={git.workspace.changeRequestOpener}
      />
    ),
    'extensions-context': extensionSection(context, 'context'),
    hive: <HiveSummarySection key={controller.sessionId} sessionId={controller.sessionId} />,
    'extensions-coordination': extensionSection(context, 'coordination'),
    'resource-catalog': resources.failed ? (
      <section className="border-t border-border p-2">
        <SessionResourcesCatalogFailure onRetry={resources.retry} />
      </section>
    ) : null,
    outputs: (
      <ResourceSummarySection
        input={{
          title: 'Outputs',
          resources: resources.outputs,
          count: resources.outputCount,
          expanded: disclosures.outputs.expanded,
          onExpandedChange: disclosures.outputs.setExpanded,
          onOpenResources: input.onOpenResources,
          onOpenImage: resources.openImage,
        }}
      />
    ),
    sources: (
      <ResourceSummarySection
        input={{
          title: 'Sources',
          resources: resources.sources,
          count: resources.sourceCount,
          expanded: disclosures.sources.expanded,
          onExpandedChange: disclosures.sources.setExpanded,
          onOpenResources: input.onOpenResources,
          onOpenImage: resources.openImage,
          onAttachSource: resources.attachSource,
          onReferenceSource: resources.referenceSource,
          inChat: isChatSession(session),
        }}
      />
    ),
    'extensions-details': extensionSection(context, 'details'),
  })
}
