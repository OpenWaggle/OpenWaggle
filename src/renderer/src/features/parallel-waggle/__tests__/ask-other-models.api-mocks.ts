import { type Mock, vi } from 'vitest'

/**
 * The preload members the Ask other models picker calls. A test file mocks `@/shared/lib/ipc` with
 * `preloadApi(apiMocks)`; it lives apart from the test support so the mock does not import the
 * module it mocks for.
 */
export const apiMocks: Record<'getDefaultLineups' | 'askOtherModels', Mock> = {
  getDefaultLineups: vi.fn(),
  askOtherModels: vi.fn(),
}
