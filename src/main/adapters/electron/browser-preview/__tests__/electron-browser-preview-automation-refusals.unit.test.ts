import { SessionId } from '@shared/types/brand'
import { DEFAULT_SETTINGS } from '@shared/types/settings'
import { fromPartial } from '@total-typescript/shoehorn'
import type { Effect as EffectType } from 'effect/Effect'
import * as Effect from 'effect/Effect'
import { beforeEach, describe, expect, it } from 'vitest'
import {
  type BrowserPreviewAutomationServiceShape,
  BrowserPreviewActionRefusedError,
} from '../../../../ports/browser-preview-automation-service'
import type { SettingsServiceShape } from '../../../../services/settings-service'
import {
  createOwner,
  createWindow,
  getBrowserPreviewElectronMocks,
  getBrowserPreviewOwnerRegistryMock,
} from './browser-preview-test-harness'

const { browserPreviewManager } = await import('../browser-preview')
const { makeBrowserPreviewAutomationService } =
  await import('../electron-browser-preview-automation-service')

const scope = { sessionId: SessionId('session-without-preview'), workingPath: '/project' }
const NO_PREVIEW = 'This session does not have a current browser preview.'

function service(enableAgentBrowserAccess = true) {
  return makeBrowserPreviewAutomationService(
    fromPartial<SettingsServiceShape>({
      get: () => Effect.succeed({ ...DEFAULT_SETTINGS, enableAgentBrowserAccess }),
    }),
  )
}

async function failure(run: () => EffectType<unknown, Error>) {
  const result = await Effect.runPromise(Effect.result(run()))
  if (result._tag !== 'Failure') throw new Error('Expected the operation to fail.')
  return result.failure
}

/** Every operation that acts on a preview the Session must already have. */
function actionsOnThePreview(automation: BrowserPreviewAutomationServiceShape) {
  const actions: readonly (readonly [string, () => EffectType<unknown, Error>])[] = [
    ['navigate', () => automation.navigate(scope, { url: 'localhost:5173' })],
    ['resize', () => automation.resize(scope, { mode: 'fill' })],
    ['appearance', () => automation.setAppearance(scope, { colorScheme: 'dark' })],
    ['snapshot', () => automation.snapshot(scope, {})],
    ['click', () => automation.click(scope, { x: 1, y: 1 })],
    ['type', () => automation.type(scope, { text: 'hello' })],
    ['press', () => automation.press(scope, { key: 'Enter' })],
    ['scroll', () => automation.scroll(scope, { deltaY: 1 })],
    ['evaluate', () => automation.evaluate(scope, { expression: 'document.title' })],
    ['wait', () => automation.waitFor(scope, { text: 'ready' })],
    ['recording start', () => automation.startRecording(scope, {})],
    ['recording stop', () => automation.stopRecording(scope, {})],
  ]
  return actions
}

// A refusal is definite: the desktop did nothing, so the agent may act on the reason (round 5 QA).
describe('browser preview automation refusals', () => {
  beforeEach(() => {
    getBrowserPreviewOwnerRegistryMock().requestOpen.mockReset()
  })

  it.each(actionsOnThePreview(service()))(
    'refuses %s in a Session with no preview before acting',
    async (_name, run) => {
      const refused = await failure(run)

      expect(refused).toBeInstanceOf(BrowserPreviewActionRefusedError)
      expect(refused.message).toBe(NO_PREVIEW)
    },
  )

  it('refuses every operation while agent browser access is off', async () => {
    for (const [name, run] of actionsOnThePreview(service(false))) {
      expect(await failure(run), name).toBeInstanceOf(BrowserPreviewActionRefusedError)
    }
  })

  it('refuses an open of a tab the Session does not have, and an open with no URL', async () => {
    const automation = service()

    const missingTab = await failure(() => automation.open(scope, { tabId: 'preview-gone' }))
    const noUrl = await failure(() => automation.open(scope, {}))

    expect(missingTab).toBeInstanceOf(BrowserPreviewActionRefusedError)
    expect(noUrl).toBeInstanceOf(BrowserPreviewActionRefusedError)
    expect(getBrowserPreviewOwnerRegistryMock().requestOpen).not.toHaveBeenCalled()
  })

  it('leaves the current preview alone when it refuses a resize of another tab', async () => {
    const { owner } = createOwner(31)
    getBrowserPreviewElectronMocks().windowFromWebContents.mockReturnValue(createWindow().window)
    const withPreviews = { sessionId: SessionId('session-with-two-previews'), workingPath: '/p' }
    const ownerKey = String(withPreviews.sessionId)
    for (const previewId of ['preview-first', 'preview-current']) {
      browserPreviewManager.open(owner, {
        previewId,
        ownerKey,
        profileId: 'default',
        url: 'https://example.com',
        bounds: { x: 0, y: 0, width: 800, height: 600 },
        visible: false,
      })
    }
    const automation = service()

    const refused = await failure(() =>
      automation.resize(withPreviews, {
        tabId: 'preview-first',
        mode: 'freeform',
        width: 1,
        height: 1,
      }),
    )

    expect(refused).toBeInstanceOf(BrowserPreviewActionRefusedError)
    expect(browserPreviewManager.findOwnedPreview(ownerKey)?.previewId).toBe('preview-current')
  })

  it('passes on the refusal of a window that does not show the Session', async () => {
    const reason = 'No renderer is registered for this browser-preview owner.'
    getBrowserPreviewOwnerRegistryMock().requestOpen.mockImplementation(async () => {
      throw new BrowserPreviewActionRefusedError(reason)
    })

    const refused = await failure(() => service().open(scope, { url: 'localhost:5173' }))

    expect(refused).toBeInstanceOf(BrowserPreviewActionRefusedError)
    expect(refused.message).toBe(reason)
  })

  it('does not call an open a refusal once the window opened it', async () => {
    // The window answered the open, then the preview was gone before it could be read.
    getBrowserPreviewOwnerRegistryMock().requestOpen.mockResolvedValue(undefined)

    const failed = await failure(() => service().open(scope, { url: 'localhost:5173' }))

    expect(failed).not.toBeInstanceOf(BrowserPreviewActionRefusedError)
  })
})
