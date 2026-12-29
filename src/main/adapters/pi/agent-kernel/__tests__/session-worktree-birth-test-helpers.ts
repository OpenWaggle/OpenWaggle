import { SessionId } from '@shared/types/brand'
import type { WorkspaceKind } from '@shared/types/git'
import type { SessionDetail } from '@shared/types/session'
import type { BoundWorkspaceResource } from '../../../../store/session-details'

export function managedWorktreeWorkspace(
  overrides: Partial<BoundWorkspaceResource> & { id: string },
) {
  return {
    projectPath: '/repo',
    kind: 'managed-worktree',
    workingPath: `/managed/${overrides.id}`,
    lifecycleState: 'pending',
    worktreeBranch: `ow/session-${overrides.id}`,
    worktreeBaseRef: 'main',
    worktreeStartFromOrigin: false,
    handoffSeedRef: null,
    handoffSeedBaseRef: null,
    handoffSeedState: 'none',
    ...overrides,
  } satisfies BoundWorkspaceResource
}

export function unrelatedWorktreeGitResult(cwd: string, args: readonly string[]) {
  if (args[0] === 'rev-parse' && args.includes('--git-common-dir')) {
    return Promise.resolve({
      code: 0,
      stdout: cwd === '/repo' ? '/repo/.git\n' : '/elsewhere/.git\n',
      stderr: '',
    })
  }
  return Promise.resolve({ code: 0, stdout: 'main\n', stderr: '' })
}

export function setupSession(extra: Partial<SessionDetail> = {}) {
  const detail: SessionDetail = {
    id: SessionId('setup-session'),
    title: 'Setup session',
    projectPath: '/repo',
    workspaceKind: 'worktree',
    messages: [],
    createdAt: 1,
    updatedAt: 1,
    ...extra,
  }
  return detail
}

export function session(
  extra: {
    id?: SessionId
    workspaceKind?: WorkspaceKind
    worktreePath?: string | null
    worktreeBaseRef?: string | null
    worktreeStartFromOrigin?: boolean
  } = {},
) {
  const detail: SessionDetail = {
    id: SessionId('sess-abcdef12'),
    title: 'S',
    projectPath: '/repo',
    messages: [],
    createdAt: 1,
    updatedAt: 1,
    ...extra,
  }
  return detail
}
