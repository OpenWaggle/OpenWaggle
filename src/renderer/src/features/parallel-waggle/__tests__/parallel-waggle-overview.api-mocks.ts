import { type Mock, vi } from 'vitest'

type OverviewApiCall =
  | 'listParallelWaggleGroups'
  | 'startParallelWaggleFusion'
  | 'keepParallelWaggleMember'
  | 'detachParallelWaggleMember'
  | 'archiveParallelWaggleGroup'
  | 'renameParallelWaggleGroup'
  | 'addParallelWaggleAttempt'
  | 'archiveSession'
  | 'listSessionsByIds'
  | 'manageProjectActions'

/** The Host calls the Overview makes, for a test's `vi.mock('@/shared/lib/ipc')` to serve. */
export const apiMocks: Record<OverviewApiCall, Mock> = {
  listParallelWaggleGroups: vi.fn(),
  startParallelWaggleFusion: vi.fn(),
  keepParallelWaggleMember: vi.fn(),
  detachParallelWaggleMember: vi.fn(),
  archiveParallelWaggleGroup: vi.fn(),
  renameParallelWaggleGroup: vi.fn(),
  addParallelWaggleAttempt: vi.fn(),
  archiveSession: vi.fn(),
  listSessionsByIds: vi.fn(),
  manageProjectActions: vi.fn(),
}
