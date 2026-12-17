import type {
  AgentDefinitionImportDiscovery,
  AgentDefinitionImportPlan,
  AgentDefinitionWritableScope,
} from '@shared/types/agent-definition-management'
import { mapWithConcurrency } from '../utils/map-with-concurrency'
import { foreignAgentDefinitionRoots } from './agent-definition-import-roots'
import {
  AGENT_DEFINITION_DISCOVERY_LIMITS,
  type AgentDefinitionDiscoveryLimits,
  FILE_SYSTEM_CONCURRENCY,
  scanError,
  scanRoots,
} from './agent-definition-import-scan'
import { planAgentDefinitionImport } from './agent-definition-importer'
import type { AgentDefinitionSemanticCatalog } from './agent-definition-semantic-validation'

/** Two found files for one name would install over each other: the later ones need review. */
function markSameDestination(plans: readonly AgentDefinitionImportPlan[]) {
  const destinations = new Set<string>()
  return plans.map((plan) => {
    const duplicate = destinations.has(plan.destinationPath)
    destinations.add(plan.destinationPath)
    if (!duplicate) return plan
    return {
      ...plan,
      needsReview: true,
      reviewReasons: [
        ...plan.reviewReasons,
        'Another file found here has the same name; import only one of them.',
      ],
    } satisfies AgentDefinitionImportPlan
  })
}

/**
 * Agent definitions of other tools on this computer, each planned for import without writing
 * anything. One unreadable file is reported in `errors` and never stops the scan.
 */
export async function discoverAgentDefinitionImports(input: {
  readonly userHome: string
  readonly projectPath?: string
  readonly targetScope: AgentDefinitionWritableScope
  readonly now: number
  readonly semanticCatalog?: AgentDefinitionSemanticCatalog
  readonly limits?: AgentDefinitionDiscoveryLimits
}) {
  const limits = input.limits ?? AGENT_DEFINITION_DISCOVERY_LIMITS
  const scan = await scanRoots(foreignAgentDefinitionRoots(input), limits)
  const planned = await mapWithConcurrency(scan.candidates, FILE_SYSTEM_CONCURRENCY, (candidate) =>
    planAgentDefinitionImport({
      ...(input.projectPath ? { projectPath: input.projectPath } : {}),
      userHome: input.userHome,
      sourcePath: candidate.sourcePath,
      sourceTool: candidate.root.sourceTool,
      targetScope: input.targetScope,
      now: input.now,
      ...(input.semanticCatalog ? { semanticCatalog: input.semanticCatalog } : {}),
    }).then(
      (plan) => ({ plan }),
      (error: unknown) => ({ error: scanError(candidate.root, candidate.sourcePath, error) }),
    ),
  )
  const plans = planned.flatMap((result) => ('plan' in result ? [result.plan] : []))
  const errors = [
    ...scan.errors,
    ...planned.flatMap((result) => ('error' in result ? [result.error] : [])),
  ]
  return {
    plans: markSameDestination(plans),
    errors,
    truncated: scan.truncated,
  } satisfies AgentDefinitionImportDiscovery
}
