import {
  type AgentSessionServices,
  type BashOperations,
  createBashToolDefinition,
  createLocalPowerShellOperations,
  createPowerShellToolDefinition,
  defineTool,
  type SessionManager,
  type ToolDefinition,
} from '@earendil-works/pi-coding-agent'
import type { ThinkingLevel } from '@shared/types/settings'
import { desktopShellEnvironmentReady } from '../../../desktop-shell-environment-process'
import { hostProxyApplied } from '../../network-proxy/network-proxy-module'
import {
  applyPreparedEnvironment,
  type PreparedEnvironment,
  withoutWorkspaceContext,
} from '../../../domain/prepared-environment'
import { withShellPiPackageDirectory } from '../../../pi-package-directory-environment'
import {
  preparedSessionEvidenceDirectory,
  SESSION_EVIDENCE_DIRECTORY_ENV,
} from '../../../utils/session-evidence-directory'
import { sessionScratchEnvironment } from '../../../utils/session-scratch-directory'
import type { RunShellCredential } from '../../../services/source-control/run-shell-provider-credential'
import type { PiModel } from '../pi-provider-catalog'
import {
  createOpenWaggleAgentSessionFromServices,
  type OpenWaggleAgentSessionOptions,
} from '../pi-session-lifecycle'
import { piExtensionCommands } from './pi-extension-commands'
import { recordedProcessGroupOperations } from './recorded-process-group-operations'
import { offersPowerShellTool } from './powershell-availability'
import { rememberRunExtensionCommands } from './run-extension-commands'
import { withShellProviderCredential } from './shell-provider-credential'
import { withShellProxyPasswordRedaction } from './shell-proxy-password'

/**
 * Drop an evidence directory the Host inherited (for example a Host started from an agent shell),
 * so a Run whose own evidence directory was not prepared never writes into another Session's.
 */
function withoutInheritedEvidenceDirectory(
  environment: NodeJS.ProcessEnv,
  evidenceDirectory: string | undefined,
) {
  if (evidenceDirectory) return environment
  const { [SESSION_EVIDENCE_DIRECTORY_ENV]: _inherited, ...rest } = environment
  return rest
}

/** Pi's own PowerShell execution, made on the first command: a Run that runs none never needs it. */
function lazyLocalPowerShellOperations() {
  let local: BashOperations | undefined
  const operations: BashOperations = {
    exec: (command, cwd, options) => {
      local ??= createLocalPowerShellOperations()
      return local.exec(command, cwd, options)
    },
  }
  return operations
}

export async function createPiSessionForRun(input: {
  readonly preparedEnvironment?: PreparedEnvironment
  /** Private per-Session temp directory exported to tool processes as TMPDIR, TMP, and TEMP. */
  readonly scratchDirectory?: string
  readonly projectRoot: string
  readonly workspacePath: string
  readonly services: AgentSessionServices
  readonly model: PiModel
  readonly sessionManager: SessionManager
  /**
   * The Session thinking level, already clamped to the model. Pi records it in the Session's
   * `thinking_level_change` entries. Without one (a Session that has no execution profile) Pi
   * restores the level those entries hold, or starts from its global default.
   */
  readonly thinkingLevel?: ThinkingLevel
  readonly openWaggleUi: OpenWaggleAgentSessionOptions['openWaggleUi']
  /**
   * The Provider credential each shell command gets (ADR 0098); none without it. Its value is
   * replaced in the command's output.
   */
  readonly shellCredential?: RunShellCredential
}) {
  // Pi's tools start from this process's environment: the user's login-shell PATH, SSH agent
  // and locale, which the Host hydrates after it listens. The proxy those may set is applied
  // first (ADR 0107), so the Run's first model request goes through it.
  await desktopShellEnvironmentReady()
  await hostProxyApplied()
  const windows = process.platform === 'win32'
  const evidenceDirectory = input.scratchDirectory
    ? preparedSessionEvidenceDirectory(input.scratchDirectory)
    : undefined
  const scratchEnvironment = input.scratchDirectory
    ? {
        ...sessionScratchEnvironment(input.scratchDirectory),
        ...(evidenceDirectory ? { [SESSION_EVIDENCE_DIRECTORY_ENV]: evidenceDirectory } : {}),
      }
    : {}
  const markAgentRun = (context: { command: string; cwd: string; env: NodeJS.ProcessEnv }) => ({
    ...context,
    env: {
      ...withoutInheritedEvidenceDirectory(
        applyPreparedEnvironment(
          applyPreparedEnvironment(
            withoutWorkspaceContext(withShellPiPackageDirectory(context.env)),
            withoutWorkspaceContext(input.preparedEnvironment ?? {}),
            windows,
          ),
          // Applied last so a setup-captured TMPDIR cannot point tools back at the shared /tmp.
          scratchEnvironment,
          windows,
        ),
        evidenceDirectory,
      ),
      // Pi's spawn context starts from the detached Host environment, not Session metadata.
      OPENWAGGLE_PROJECT_ROOT: input.projectRoot,
      OPENWAGGLE_WORKTREE_PATH: input.workspacePath,
      OPENWAGGLE_AGENT_RUN: '1',
    },
  })
  const shellCredential = input.shellCredential
  const withCredential = (shell: BashOperations) => {
    const operations = withShellProxyPasswordRedaction(shell)
    return shellCredential ? withShellProviderCredential(operations, shellCredential) : operations
  }
  // Pi 1.10 hands Git Bash on Windows its command in a variable itself (earendil-works/pi#12340,
  // OpenWaggle #583), so the command goes to Pi as the agent wrote it.
  const customTools: ToolDefinition[] = [
    defineTool(
      createBashToolDefinition(input.services.cwd, {
        spawnHook: markAgentRun,
        operations: withCredential(recordedProcessGroupOperations()),
      }),
    ),
    ...(offersPowerShellTool(process.platform)
      ? [
          defineTool(
            createPowerShellToolDefinition(input.services.cwd, {
              spawnHook: markAgentRun,
              operations: withCredential(lazyLocalPowerShellOperations()),
            }),
          ),
        ]
      : []),
  ]
  const hasExistingMessages = input.sessionManager.buildSessionContext().messages.length > 0
  const result = await createOpenWaggleAgentSessionFromServices({
    services: input.services,
    model: input.model,
    sessionManager: input.sessionManager,
    ...(input.openWaggleUi === undefined ? {} : { openWaggleUi: input.openWaggleUi }),
    customTools,
    ...(!hasExistingMessages && input.thinkingLevel ? { thinkingLevel: input.thinkingLevel } : {}),
  })
  if (hasExistingMessages && input.thinkingLevel) {
    result.session.setThinkingLevel(input.thinkingLevel)
  }
  // The slash menu lists the commands of the extensions only a Run loads.
  if (input.openWaggleUi) {
    rememberRunExtensionCommands(input.openWaggleUi.sessionId, piExtensionCommands(result.session))
  }
  return result
}
