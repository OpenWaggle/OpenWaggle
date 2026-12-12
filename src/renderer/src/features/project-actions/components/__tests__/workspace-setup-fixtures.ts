import type { ActionCatalog, PreparationDefinition } from '@shared/types/action-definitions'
import type {
  PreparationExecution,
  PreparationStatus,
  WorkspacePreparation,
} from '@shared/types/workspace-preparation'
import { actionCatalog } from './native-action-fixtures'

export const COMMAND_SETUP = {
  id: 'setup',
  profileId: 'default',
  phase: 'setup',
  invocation: { type: 'command', command: 'pnpm install', directory: '.' },
} as const satisfies PreparationDefinition
export const TASK_SETUP = {
  id: 'setup',
  profileId: 'default',
  phase: 'setup',
  invocation: {
    type: 'task',
    task: {
      provider: 'package-script',
      source: 'website/package.json',
      task: 'bootstrap',
      directory: 'website',
    },
  },
} as const satisfies PreparationDefinition

export const CLEANUP = {
  id: 'cleanup',
  profileId: 'default',
  phase: 'cleanup',
  invocation: { type: 'command', command: 'rm -rf node_modules', directory: '.' },
} as const satisfies PreparationDefinition

export function catalogWith(
  setup: PreparationDefinition | null,
  review = 'enabled' as const,
  cleanup: PreparationDefinition | null = null,
) {
  const catalog: ActionCatalog = {
    ...actionCatalog(),
    preparation: [setup, cleanup].flatMap((definition) =>
      definition ? [{ source: 'local' as const, review, definition }] : [],
    ),
  }
  return catalog
}

export function execution(
  status: PreparationStatus,
  overrides: Partial<PreparationExecution> = {},
) {
  const result: PreparationExecution = {
    status,
    attemptId: null,
    startedAt: null,
    finishedAt: null,
    exitCode: null,
    error: null,
    output: '',
    truncated: false,
    ...overrides,
  }
  return result
}

export function snapshot(
  setup: PreparationDefinition | null,
  overrides: Partial<WorkspacePreparation> & {
    readonly review?: 'enabled' | 'disabled' | 'required'
  } = {},
) {
  const { review = 'enabled', ...rest } = overrides
  const state: WorkspacePreparation = {
    workspaceId: 'workspace',
    revision: 4,
    snapshot: {
      profile: { id: 'default', name: 'Default' },
      capturedAt: 1,
      definitions: setup ? [{ source: 'local', review, definition: setup }] : [],
    },
    setup: execution('idle'),
    cleanup: execution('idle'),
    updateAvailable: false,
    ...rest,
  }
  return state
}
