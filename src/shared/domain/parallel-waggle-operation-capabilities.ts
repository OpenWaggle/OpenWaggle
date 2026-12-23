/**
 * The Session capabilities each Parallel Waggle operation needs (v1.1, ADR 0105). Starting work
 * asks what launching a Session asks (`sessions:create` and `sessions:start`); the rest ask what
 * the same act on a Session asks. The Host checks them on every Session an operation reaches, and
 * an `openwaggle mcp serve` process advertises only the operations its grants allow.
 */
import { match, matchBy } from '@openwaggle/ts-match'
import type { ParallelWaggleOperationCommand } from '@shared/types/parallel-waggle-operations'
import type { SessionCapability } from '@shared/types/session-capability'

export function parallelWaggleOperationCapabilities(command: ParallelWaggleOperationCommand) {
  const capabilities: readonly SessionCapability[] = matchBy(command, 'operation')
    .with('run', (run) =>
      run.fromSession === undefined
        ? ['sessions:create', 'sessions:start']
        : ['sessions:create', 'sessions:start', 'sessions:read'],
    )
    .with('fuse', () => ['sessions:create', 'sessions:start'])
    .with('wait', 'read', () => ['sessions:read'])
    .with('list', () => ['sessions:discover'])
    .with('keep', 'archive', 'rename', () => ['sessions:organize'])
    .with('retry', () => ['sessions:message'])
    .exhaustive()
  return capabilities
}

/** What the least demanding call of an operation needs, to decide whether a server advertises it. */
export function parallelWaggleOperationBaseCapabilities(
  operation: ParallelWaggleOperationCommand['operation'],
) {
  const capabilities: readonly SessionCapability[] = match(operation)
    .with('run', 'fuse', () => ['sessions:create', 'sessions:start'])
    .with('wait', 'read', () => ['sessions:read'])
    .with('list', () => ['sessions:discover'])
    .with('keep', 'archive', 'rename', () => ['sessions:organize'])
    .with('retry', () => ['sessions:message'])
    .exhaustive()
  return capabilities
}
