import * as SqlClient from 'effect/sql/SqlClient'
import type { LocalSessionCommandResult } from '@shared/types/local-session-protocol'
import * as Effect from 'effect/Effect'
import { dispatchNonHostUiLocalSessionCommand } from '../application/local-session-command-dispatcher'
import type { ActionRunService } from '../ports/action-run-service'
import type { AgentKernelService } from '../ports/agent-kernel-service'
import type { AgentRunInterruptionService } from '../ports/agent-run-interruption-service'
import type { AgentSteeringService } from '../ports/agent-steering-service'
import type { DesktopServiceBroker } from '../ports/desktop-service-broker'
import type { ExplicitWaggleOperationJournal } from '../ports/explicit-waggle-operation-journal'
import type { ExtensionLifecycleRepository } from '../ports/extension-lifecycle-repository'
import type { ExtensionManagerService } from '../ports/extension-manager-service'
import type { ExtensionProjectOverridesRepository } from '../ports/extension-project-overrides-repository'
import type { InlineVisualizationService } from '../ports/inline-visualization-service'
import type { LocalSessionProfileRepository } from '../ports/local-session-profile-repository'
import type { ProviderService } from '../ports/provider-service'
import type { ChatProjectMoveRepository } from '../ports/chat-project-move-repository'
import type { ParallelWaggleService } from '../ports/parallel-waggle-service'
import type { ParallelWaggleSettingsRepository } from '../ports/parallel-waggle-settings-repository'
import type { ScheduledTaskRepository } from '../ports/scheduled-task-repository'
import type { SessionAuthorizationTargetRepository } from '../ports/session-authorization-target-repository'
import type { SessionControlAttachmentService } from '../ports/session-control-attachment-service'
import type { SessionControlIdentityService } from '../ports/session-control-identity-service'
import type { SessionControlOperationJournal } from '../ports/session-control-operation-journal'
import type { SessionControlRepository } from '../ports/session-control-repository'
import type { SessionControlRunExecutor } from '../ports/session-control-run-executor'
import type { SessionControlRunLifecycleRepository } from '../ports/session-control-run-lifecycle-repository'
import type { SessionDelegationRepository } from '../ports/session-delegation-repository'
import type { SessionDescendantRunRepository } from '../ports/session-descendant-run-repository'
import type { SessionExportArtifactWriter } from '../ports/session-export-artifact-writer'
import type { SessionExportLiveAuthority } from '../ports/session-export-live-authority'
import type { SessionExportOperationRepository } from '../ports/session-export-operation-repository'
import type { SessionExportResourceResolver } from '../ports/session-export-resource-resolver'
import type { SessionLifecycleIdentityService } from '../ports/session-lifecycle-identity-service'
import type { SessionLifecyclePreparationService } from '../ports/session-lifecycle-preparation-service'
import type { SessionLifecycleRepository } from '../ports/session-lifecycle-repository'
import type { SessionOrchestrationUpdateDeliveryService } from '../ports/session-orchestration-update-delivery-service'
import type { SessionOrganizationRepository } from '../ports/session-organization-repository'
import type { SessionProjectionRepository } from '../ports/session-projection-repository'
import type { SessionQueryRepository } from '../ports/session-query-repository'
import type { SessionReportDeliveryService } from '../ports/session-report-delivery-service'
import type { SessionReportRepository } from '../ports/session-report-repository'
import type { SessionRepository } from '../ports/session-repository'
import type { SessionResourceImageValidator } from '../ports/session-resource-image-validator'
import type { SessionResourceRepository } from '../ports/session-resource-repository'
import type { SessionResourceStore } from '../ports/session-resource-store'
import type { SessionWaitService } from '../ports/session-wait-service'
import type { SessionWorkspaceHandoffService } from '../ports/session-workspace-handoff-service'
import type { SessionWorkspaceResourceRepository } from '../ports/session-workspace-resource-repository'
import type { TerminalService } from '../ports/terminal-service'
import type { SettingsService } from '../services/settings-service'
import { runEffectWithAbortSignal } from '../utils/run-effect-with-abort-signal'
import { admitSessionToolCommand } from './session-tool-command-admission'
import { installSessionToolGateway } from './session-tool-gateway'
import {
  admitSessionToolMutation,
  admitSessionToolObservation,
} from './session-tool-mutation-admission'

export { resolveSessionToolAgentCaller } from './session-tool-agent-caller'

export type SessionToolDependencies =
  | SqlClient.SqlClient
  | AgentKernelService
  | AgentRunInterruptionService
  | AgentSteeringService
  | DesktopServiceBroker
  | TerminalService
  | ActionRunService
  | SessionWorkspaceResourceRepository
  | ExtensionLifecycleRepository
  | ExtensionManagerService
  | ExtensionProjectOverridesRepository
  | ExplicitWaggleOperationJournal
  | InlineVisualizationService
  | LocalSessionProfileRepository
  | SessionAuthorizationTargetRepository
  | SessionControlAttachmentService
  | SessionControlIdentityService
  | SessionControlOperationJournal
  | SessionControlRepository
  | SessionControlRunExecutor
  | SessionControlRunLifecycleRepository
  | SessionLifecycleIdentityService
  | SessionLifecyclePreparationService
  | SessionLifecycleRepository
  | SessionOrchestrationUpdateDeliveryService
  | SessionOrganizationRepository
  | ChatProjectMoveRepository
  | SessionWorkspaceHandoffService
  | SessionQueryRepository
  | SessionReportRepository
  | SessionResourceImageValidator
  | SessionResourceRepository
  | SessionResourceStore
  | SessionReportDeliveryService
  | SessionProjectionRepository
  | SessionRepository
  | SessionDelegationRepository
  | SessionDescendantRunRepository
  | SessionExportArtifactWriter
  | SessionExportLiveAuthority
  | SessionExportOperationRepository
  | SessionExportResourceResolver
  | SessionWaitService
  | ProviderService
  | ParallelWaggleService
  | ParallelWaggleSettingsRepository
  | ScheduledTaskRepository
  | SettingsService

export const installAppSessionToolGateway = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient
  const dependencies = yield* Effect.context<SessionToolDependencies>()
  const release = installSessionToolGateway(async (input) => {
    if (
      input.payload.contract === 'host-ui-v1' ||
      input.payload.contract === 'local-update-v1' ||
      input.payload.contract === 'local-host-v1' ||
      input.payload.contract === 'desktop-service-v1'
    ) {
      throw new Error('The agent Session tool cannot invoke Host UI operations.')
    }
    const { caller, payload } = await admitSessionToolCommand(sql, {
      sourceSessionId: input.sourceSessionId,
      sourceRunId: input.sourceRunId,
      workingDirectory: input.workingDirectory,
      payload: input.payload,
      ...(input.signal ? { signal: input.signal } : {}),
    })
    const command = Effect.suspend(() => {
      const dispatched: Effect.Effect<LocalSessionCommandResult, unknown, SessionToolDependencies> =
        dispatchNonHostUiLocalSessionCommand({
          caller,
          payload,
          ...(input.signal ? { signal: input.signal } : {}),
          mutationAdmission: () =>
            admitSessionToolMutation({
              sql,
              sessionId: input.sourceSessionId,
              runId: input.sourceRunId,
              workingDirectory: input.workingDirectory,
              ...(input.signal ? { signal: input.signal } : {}),
            }),
          observationAdmission: () =>
            admitSessionToolObservation({
              sql,
              sessionId: input.sourceSessionId,
              runId: input.sourceRunId,
              workingDirectory: input.workingDirectory,
              ...(input.signal ? { signal: input.signal } : {}),
            }),
        })
      return dispatched
    })
    return runEffectWithAbortSignal(command.pipe(Effect.provide(dependencies)), input.signal)
  })
  yield* Effect.addFinalizer(() => Effect.sync(release))
})
