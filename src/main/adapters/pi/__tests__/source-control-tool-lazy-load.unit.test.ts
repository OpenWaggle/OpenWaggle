import { beforeEach, describe, expect, it, vi } from 'vitest'
import { sourceControlToolHarness } from './source-control-tool.test-harness'

const { loadPullRequestTools } = vi.hoisted(() => ({
  loadPullRequestTools: vi.fn(() => import('../pull-request-tools/pull-request-tools-api')),
}))

vi.mock('../pull-request-tools/pull-request-tools-extension', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../pull-request-tools/pull-request-tools-extension')>()),
  loadPullRequestTools,
}))

beforeEach(() => {
  loadPullRequestTools.mockClear()
})

describe('source_control in the pull request tools module', () => {
  it('registers the tool without loading the module', () => {
    const { parameters } = sourceControlToolHarness()

    expect(parameters).toBeDefined()
    expect(loadPullRequestTools).not.toHaveBeenCalled()
  })

  it('does not load the module for arguments it refuses', async () => {
    const { run } = sourceControlToolHarness()

    const result = await run({ action: 'erase' })

    expect(result).toMatchObject({ isError: true })
    expect(loadPullRequestTools).not.toHaveBeenCalled()
  })

  it('loads the module on the first status and answers from it', async () => {
    const { run, backend } = sourceControlToolHarness()

    const result = await run({ action: 'status' })

    expect(loadPullRequestTools).toHaveBeenCalledTimes(1)
    expect(result).not.toHaveProperty('isError')
    expect(result.details).toMatchObject({ repository: 'git.acme.io/platform/web/app' })
    expect(backend.openWorkingTree).toHaveBeenCalledTimes(1)
  })

  it('reports a module that cannot load as the call failing', async () => {
    loadPullRequestTools.mockRejectedValueOnce(new Error('The module could not load.'))
    const { run, backend } = sourceControlToolHarness()

    const result = await run({ action: 'status' })

    expect(result).toMatchObject({
      isError: true,
      content: [{ type: 'text', text: 'The module could not load.' }],
    })
    expect(backend.openWorkingTree).not.toHaveBeenCalled()
  })
})
