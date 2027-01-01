import type {
  RepositoryPublishPrepareResult,
  RepositoryPublishRequest,
  RepositoryPublishResult,
} from '@shared/types/repository-publish'
import { fromAny } from '@total-typescript/shoehorn'
import * as Effect from 'effect/Effect'
import { beforeEach, describe, expect, it, vi } from 'vitest'

/* Desktop confirmation gate for publishing a local repository (#702 story 68). */

const mocks = vi.hoisted(() => ({
  relayingHandle: vi.fn(),
  invokeHost: vi.fn(),
  showMessageBox: vi.fn(),
}))

class RelayedHostResult {
  readonly value: unknown
  constructor(value: unknown) {
    this.value = value
  }
}

vi.mock('../../typed-ipc', () => ({ relayingHandle: mocks.relayingHandle, RelayedHostResult }))
vi.mock('../../../application/gui-session-command-router', () => ({
  invokeConfiguredHostUi: mocks.invokeHost,
}))
vi.mock('../../../desktop-ui', () => ({
  browserWindowFromWebContents: () => null,
  showMessageBox: mocks.showMessageBox,
}))

const REQUEST: RepositoryPublishRequest = {
  projectPath: '/work/widgets',
  provider: 'github',
  host: 'github.com',
  owner: 'mona',
  ownerKind: 'personal',
  name: 'widgets',
  visibility: 'public',
}

const CONFIRM_PREPARE: Extract<RepositoryPublishPrepareResult, { readonly status: 'confirm' }> = {
  status: 'confirm',
  expected: { remoteName: 'origin', branch: 'main', owner: 'mona', upstream: null },
  confirmation: {
    title: 'Publish repository to GitHub',
    message: 'Create public repository mona/widgets on github.com and push main?',
    detail: 'Host: GitHub (github.com)\nRepository: mona/widgets\nVisibility: Public',
    confirmLabel: 'Publish repository',
  },
}

const PUBLISHED: RepositoryPublishResult = {
  status: 'published',
  repository: { provider: 'github', host: 'github.com', owner: 'mona', repository: 'widgets' },
  webUrl: 'https://github.com/mona/widgets',
  cloneUrl: 'https://github.com/mona/widgets.git',
  remoteName: 'origin',
  branch: 'main',
  visibility: 'public',
}

async function invoke(operation: unknown) {
  const { registerRepositoryPublishHandler } = await import('../repository-publish-handler')
  registerRepositoryPublishHandler()
  const handler: unknown = mocks.relayingHandle.mock.calls.at(-1)?.[1]
  if (typeof handler !== 'function') throw new Error('Expected the publish relay.')
  const result: unknown = await Effect.runPromise(handler({ sender: {} }, operation))
  return result instanceof RelayedHostResult ? result.value : result
}

function hostActions() {
  return mocks.invokeHost.mock.calls.map((call) => {
    const args: unknown = call[1]
    if (!Array.isArray(args)) return undefined
    const first: unknown = args[0]
    return typeof first === 'object' && first !== null && 'action' in first
      ? first.action
      : undefined
  })
}

beforeEach(() => {
  vi.clearAllMocks()
})

describe('repository publish IPC confirmation handler', () => {
  it('relays inspect directly to the Host without showing a confirmation dialog', async () => {
    const inspected = {
      status: 'unavailable',
      reason: 'no-commits',
      message: 'No commits.',
      projectPath: '/work/widgets',
    }
    mocks.invokeHost.mockResolvedValueOnce({ handled: true, result: inspected })

    await expect(invoke({ action: 'inspect', projectPath: '/work/widgets' })).resolves.toEqual(
      inspected,
    )
    expect(mocks.showMessageBox).not.toHaveBeenCalled()
    expect(hostActions()).toEqual(['inspect'])
  })

  it('asks native confirmation starting on Cancel and calls Host confirm when confirmed', async () => {
    mocks.invokeHost
      .mockResolvedValueOnce({ handled: true, result: CONFIRM_PREPARE })
      .mockResolvedValueOnce({ handled: true, result: PUBLISHED })
    mocks.showMessageBox.mockResolvedValueOnce({ response: 1 })

    await expect(invoke({ action: 'publish', request: REQUEST })).resolves.toEqual(PUBLISHED)

    expect(mocks.showMessageBox).toHaveBeenCalledWith(null, {
      type: 'warning',
      title: CONFIRM_PREPARE.confirmation.title,
      message: CONFIRM_PREPARE.confirmation.message,
      detail: CONFIRM_PREPARE.confirmation.detail,
      buttons: ['Cancel', 'Publish repository'],
      defaultId: 0,
      cancelId: 0,
      noLink: true,
    })
    expect(hostActions()).toEqual(['prepare', 'confirm'])
    // Host confirm carries what the person was shown, so it can refuse a repository that changed.
    expect(mocks.invokeHost.mock.calls[1]?.[1]).toEqual([
      { action: 'confirm', request: REQUEST, expected: CONFIRM_PREPARE.expected },
    ])
  })

  it('returns cancelled and never calls Host confirm when Cancel is clicked', async () => {
    mocks.invokeHost.mockResolvedValueOnce({ handled: true, result: CONFIRM_PREPARE })
    mocks.showMessageBox.mockResolvedValueOnce({ response: 0 })

    await expect(invoke({ action: 'publish', request: REQUEST })).resolves.toEqual({
      status: 'cancelled',
      message: 'Nothing was created or pushed.',
    })
    expect(hostActions()).toEqual(['prepare'])
  })

  // Regression guard matching #797: showMessageBox throwing must return UNCONFIRMED, never a defect.
  it('returns UNCONFIRMED failure and never calls Host confirm when showMessageBox throws', async () => {
    mocks.invokeHost.mockResolvedValueOnce({ handled: true, result: CONFIRM_PREPARE })
    mocks.showMessageBox.mockRejectedValueOnce(new Error('Dialog blocked under automation'))

    await expect(invoke({ action: 'publish', request: REQUEST })).resolves.toEqual({
      status: 'failed',
      code: 'unknown',
      message:
        'OpenWaggle could not ask you to confirm publishing this repository, so nothing was created or pushed. Try again.',
    })
    expect(hostActions()).toEqual(['prepare'])
  })

  it('returns refused failure without showing a dialog when Host prepare refuses', async () => {
    mocks.invokeHost.mockResolvedValueOnce({
      handled: true,
      result: { status: 'refused', code: 'no-commits', message: 'Make at least one commit.' },
    })

    await expect(invoke({ action: 'publish', request: REQUEST })).resolves.toEqual({
      status: 'failed',
      code: 'no-commits',
      message: 'Make at least one commit.',
    })
    expect(mocks.showMessageBox).not.toHaveBeenCalled()
    expect(hostActions()).toEqual(['prepare'])
  })

  it.each(['confirm', 'prepare'])(
    'refuses direct renderer %s action without invoking the Host',
    async (action) => {
      await expect(invoke(fromAny({ action, request: REQUEST }))).resolves.toMatchObject({
        status: 'failed',
        code: 'invalid-input',
      })
      expect(mocks.invokeHost).not.toHaveBeenCalled()
      expect(mocks.showMessageBox).not.toHaveBeenCalled()
    },
  )
})
