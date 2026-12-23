import type { ExtensionFactory, InlineExtension } from '@earendil-works/pi-coding-agent'
import { WAGGLE_AGREE_TOOL_NAME } from '@openwaggle/waggle-core'
import type {
  AgentKernelRunInput,
  AgentKernelWaggleRunOptions,
} from '../../../ports/agent-kernel-service'
import {
  agentRunContextAllowlists,
  createAgentRunContextExtension,
  createAgentToolAllowlistGuard,
} from '../agent-run-context-extension'
import { createDelegationSpecificationUpdateExtension } from '../delegation-specification-update-extension'
import { createMemoryExtension } from '../memory-extension'
import { createOrchestrationUpdateExtension } from '../orchestration-update-extension'
import { createPeerAgentReportExtension } from '../peer-agent-report-extension'
import { createRunAttributionExtension } from '../run-attribution-extension'
import type { PiRuntimeExtensionIsolationInput } from './runtime-extension-isolation'

export type PiWaggleKernelRunInput = AgentKernelRunInput & {
  readonly waggle: AgentKernelWaggleRunOptions
  /**
   * The tree this turn runs in, already resolved (and born, for a worktree-mode session) by
   * the caller. Passed in rather than re-derived: worktree birth persists the new path with
   * SQL without mutating the `SessionDetail` it was given, so calling it twice would try to
   * create the same worktree again and fail.
   */
  readonly workingPath: string
  readonly visualizationDirectory?: string
  readonly scratchDirectory?: string
  readonly sessionsExtensionFactory?: ExtensionFactory
  readonly extensionFactories?: readonly InlineExtension[]
  readonly trustedExtensionFactories?: readonly ExtensionFactory[]
  readonly systemPromptAppendices?: readonly string[]
} & PiRuntimeExtensionIsolationInput

function waggleAllowlists(input: PiWaggleKernelRunInput) {
  return agentRunContextAllowlists({
    ...input,
    ...(input.waggle.config.stop.stopEarlyOnAgreement
      ? { extraToolNames: [WAGGLE_AGREE_TOOL_NAME] }
      : {}),
  })
}

export function createWaggleRunExtensions(
  input: PiWaggleKernelRunInput,
  waggleFactory: ExtensionFactory,
) {
  const peerReports = createPeerAgentReportExtension({
    runId: input.runId,
    pendingReports: input.peerAgentReports ?? [],
    onDelivered: input.onPeerAgentReportsDelivered ?? (() => {}),
  })
  const orchestrationUpdates = createOrchestrationUpdateExtension({
    runId: input.runId,
    pendingUpdates: input.orchestrationUpdates ?? [],
    onDelivered: input.onOrchestrationUpdatesDelivered ?? (() => {}),
  })
  const specificationUpdates = createDelegationSpecificationUpdateExtension({
    runId: input.runId,
    pendingUpdates: input.delegationSpecificationUpdates ?? [],
    onDelivered: input.onDelegationSpecificationUpdatesDelivered ?? (() => {}),
  })

  const allowlists = waggleAllowlists(input)
  // First of the Run's inline extensions, so a refused call never reaches OpenWaggle's approval.
  const allowlistGuard = createAgentToolAllowlistGuard(allowlists)
  return {
    factories: [
      ...(allowlistGuard ? [allowlistGuard] : []),
      createRunAttributionExtension(input.runId),
      peerReports.factory,
      orchestrationUpdates.factory,
      specificationUpdates.factory,
      ...(input.sessionsExtensionFactory ? [input.sessionsExtensionFactory] : []),
      // The Session's notes in its opening and search_notes; a Waggle never saves (#622).
      ...(input.memory ? [createMemoryExtension(input.memory)] : []),
      ...(input.extensionFactories ?? []),
      ...(input.sessionIdentityContext
        ? [
            createAgentRunContextExtension({
              sessionIdentityContext: input.sessionIdentityContext,
              ...(input.runIdentityContext ? { runIdentityContext: input.runIdentityContext } : {}),
              ...(input.agentInstructions ? { agentInstructions: input.agentInstructions } : {}),
              ...allowlists,
            }),
          ]
        : []),
    ],
    trustedFactories: [...(input.trustedExtensionFactories ?? []), waggleFactory],
    close() {
      peerReports.close()
      orchestrationUpdates.close()
      specificationUpdates.close()
    },
  }
}
