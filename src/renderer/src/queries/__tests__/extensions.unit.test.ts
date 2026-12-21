import { QueryClient } from '@tanstack/react-query'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { extensionContributionsQueryOptions } from '../extensions'

const PROJECT_PATH = '/tmp/project'

const apiMock = vi.hoisted(() => ({
  applyExtensionPackageRemove: vi.fn(),
  listExtensionContributions: vi.fn(),
  listExtensionPackages: vi.fn(),
  setExtensionEnabled: vi.fn(),
  setExtensionProjectDisabled: vi.fn(),
}))

vi.mock('@/shared/lib/ipc', () => ({
  api: apiMock,
}))

function queryClient() {
  return new QueryClient({
    defaultOptions: {
      queries: { retry: false },
    },
  })
}

describe('extensionContributionsQueryOptions', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    apiMock.listExtensionContributions.mockResolvedValue({
      projectPaths: [PROJECT_PATH],
      entries: [],
    })
  })

  it('omits session context for project-only contribution discovery', async () => {
    await queryClient().query(extensionContributionsQueryOptions([PROJECT_PATH]))

    expect(apiMock.listExtensionContributions).toHaveBeenCalledWith({
      projectPaths: [PROJECT_PATH],
    })
  })

  it('includes session context when contribution discovery is session-scoped', async () => {
    await queryClient().query(
      extensionContributionsQueryOptions([PROJECT_PATH], { sessionId: 'session-1' }),
    )

    expect(apiMock.listExtensionContributions).toHaveBeenCalledWith({
      projectPaths: [PROJECT_PATH],
      sessionId: 'session-1',
    })
  })
})
