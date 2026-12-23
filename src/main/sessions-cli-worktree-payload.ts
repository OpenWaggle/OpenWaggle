import type { LocalSessionCommandPayload } from '@shared/types/local-session-protocol'
import { SESSION_CONTROL_CONTRACT_VERSION } from '@shared/types/session-control'
import { SESSION_QUERY_CONTRACT_VERSION } from '@shared/types/session-query'
import { resolveCliProjectPath } from './cli-project-path'
import { option, type ParsedArguments } from './mcp-cli-arguments'
import { required, requiredSessionId } from './sessions-cli-arguments'

type WorktreeCliCommand = 'worktrees-list' | 'worktree-remove' | 'worktree-recreate'

/** `--project`, or the project the working directory stands for, as the Session Host maps it. */
function projectOf(arguments_: ParsedArguments, workingDirectory: string) {
  const projectPath = option(arguments_, 'project')
  return projectPath
    ? { projectPath: resolveCliProjectPath(projectPath, workingDirectory) }
    : { workingPath: workingDirectory }
}

/** `worktrees-list`, `worktree-remove <path>` and `worktree-recreate <session>` (ADR 0053). */
function buildWorktreeCliPayload(
  command: WorktreeCliCommand,
  arguments_: ParsedArguments,
  workingDirectory: string,
) {
  if (command === 'worktrees-list') {
    const payload: LocalSessionCommandPayload = {
      contract: 'session-query-v2',
      request: {
        contractVersion: SESSION_QUERY_CONTRACT_VERSION,
        requestId: globalThis.crypto.randomUUID(),
        query: { operation: 'worktrees-list', ...projectOf(arguments_, workingDirectory) },
      },
    }
    return payload
  }
  const payload: LocalSessionCommandPayload = {
    contract: 'session-control-v2',
    request: {
      contractVersion: SESSION_CONTROL_CONTRACT_VERSION,
      requestId: globalThis.crypto.randomUUID(),
      idempotencyKey: option(arguments_, 'idempotency-key') ?? globalThis.crypto.randomUUID(),
      command:
        command === 'worktree-remove'
          ? {
              operation: command,
              path: resolveCliProjectPath(
                required(arguments_.positionals[0], 'Worktree path'),
                workingDirectory,
              ),
              ...projectOf(arguments_, workingDirectory),
            }
          : { operation: command, sessionId: requiredSessionId(arguments_.positionals[0]) },
    },
  }
  return payload
}

/** The worktree subcommands' payload builders, by subcommand. */
export function worktreeCliPayloadBuilders(arguments_: ParsedArguments, workingDirectory: string) {
  return Object.fromEntries(
    (['worktrees-list', 'worktree-remove', 'worktree-recreate'] as const).map((command) => [
      command,
      () => buildWorktreeCliPayload(command, arguments_, workingDirectory),
    ]),
  )
}
