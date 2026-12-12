import { ATTACHMENT } from '@shared/constants/resource-limits'
import { SESSION_DRAFT_HANDOVER_LIMITS } from '@shared/session-draft-handover-limits'
import { SESSION_INPUT_LIMITS } from '@shared/session-input-limits'
import type { SessionDraft, SessionDraftHandover } from '@shared/types/session-pop-out'
import { describe, expect, it } from 'vitest'
import {
  asSender,
  fromMain,
  harness,
  invoke,
  popOut,
  SESSION,
} from './session-pop-out.test-harness'

/*
 * Every pop-out channel refuses an argument past its bounds, each field's own and the handover's
 * together, before the controller sees it.
 */
const LONG_ID = 'x'.repeat(4097)
const LONG_ROUTE = `?${'x'.repeat(16_384)}`

function image(id: string) {
  return {
    id,
    kind: 'image',
    name: `${id}.png`,
    path: `/tmp/${id}.png`,
    mimeType: 'image/png',
    sizeBytes: 3,
    extractedText: '',
  } as const
}

function draft(position: string, input = 'text', attachments: SessionDraft['attachments'] = []) {
  const value: SessionDraft = {
    position,
    projectPath: '/p',
    input,
    attachments,
    wagglePreset: null,
  }
  return value
}

function handover(
  drafts: readonly SessionDraft[],
  previews: SessionDraftHandover['previews'] = [],
) {
  const value: SessionDraftHandover = { drafts, editedPending: false, previews }
  return value
}

const images = (count: number, prefix: string) =>
  Array.from({ length: count }, (_, index) => image(`${prefix}-${String(index)}`))

/** The handovers past a bound, by what they break. */
function oversizedHandovers() {
  const halfImage = new Uint8Array(ATTACHMENT.MAX_IMAGE_SIZE_BYTES / 2 + 1)
  const halfText = 'x'.repeat(SESSION_INPUT_LIMITS.persistedTextBytes / 2 + 1)
  return {
    'too many drafts': handover(Array.from({ length: 257 }, (_, i) => draft(`node:${String(i)}`))),
    'too many attachments in one draft': handover([draft('main', 'text', images(65, 'a'))]),
    'too many attachments together': handover(
      Array.from({ length: 5 }, (_, i) => draft(`node:${String(i)}`, 'text', images(60, `d${i}`))),
    ),
    'too much text together': handover([draft('main', halfText), draft('node:n', halfText)]),
    'a preview too large': handover(
      [draft('main', 'text', [image('big')])],
      [
        {
          attachmentId: 'big',
          mimeType: 'image/png',
          bytes: new Uint8Array(ATTACHMENT.MAX_IMAGE_SIZE_BYTES + 1),
        },
      ],
    ),
    'previews too large together': handover(
      [draft('main', 'text', [image('one'), image('two')])],
      [
        { attachmentId: 'one', mimeType: 'image/png', bytes: halfImage },
        { attachmentId: 'two', mimeType: 'image/png', bytes: halfImage },
      ],
    ),
    'an id too long': handover([draft(LONG_ID)]),
  }
}

describe('the pop-out channels refuse an argument past its bounds', () => {
  it('opens no pop-out for an oversized Session id, branch or handover', async () => {
    const refused = [
      { sessionId: LONG_ID },
      { sessionId: SESSION, branchId: LONG_ID },
      ...Object.values(oversizedHandovers()).map((drafts) => ({ sessionId: SESSION, drafts })),
    ]
    for (const request of refused) {
      await expect(invoke('session-pop-out:open', fromMain(), request)).rejects.toThrow()
    }
    expect(harness.shell.openPopOutWindow).not.toHaveBeenCalled()
  })

  it('keeps no sync past its bounds', async () => {
    const window = await popOut(SESSION)
    for (const [broken, oversized] of Object.entries(oversizedHandovers())) {
      await expect(
        invoke('session-pop-out:sync-drafts', asSender(window), {
          sessionId: SESSION,
          handover: oversized,
          final: false,
        }),
        broken,
      ).rejects.toThrow()
    }
    await expect(
      invoke('session-pop-out:read-drafts', asSender(window), { sessionId: SESSION }),
    ).resolves.toBeNull()
  })

  it('refuses an oversized return, close, or main window request', async () => {
    const window = await popOut(SESSION)
    const sender = asSender(window)
    const refused: [string, unknown][] = [
      ['session-pop-out:return', { sessionId: SESSION, search: LONG_ROUTE }],
      ['session-pop-out:return', { sessionId: SESSION, search: 'branch=b' }],
      [
        'session-pop-out:return',
        { sessionId: SESSION, search: '', reveal: { kind: 'surface', surface: LONG_ID } },
      ],
      [
        'session-pop-out:return',
        {
          sessionId: SESSION,
          search: '',
          reveal: { kind: 'turn-diff', turnId: LONG_ID, filePath: null },
        },
      ],
      ['session-pop-out:close', { sessionId: LONG_ID }],
      ['session-pop-out:read-drafts', { sessionId: LONG_ID }],
      ['session-pop-out:open-in-main-window', { kind: 'location', href: `/${'x'.repeat(16_384)}` }],
      ['session-pop-out:open-in-main-window', { kind: 'location', href: '//example.com' }],
      [
        'session-pop-out:open-in-main-window',
        { kind: 'open-session', sessionId: SESSION, search: LONG_ROUTE },
      ],
    ]
    for (const [channel, request] of refused) {
      await expect(invoke(channel, sender, request), channel).rejects.toThrow()
    }
    expect(window.window.isDestroyed()).toBe(false)
    await expect(invoke('app:take-main-window-navigation-request', fromMain())).resolves.toBeNull()
  })

  it('keeps no more preview bytes than one handover carries across syncs that each fit', async () => {
    const window = await popOut(SESSION)
    const bytes = new Uint8Array(ATTACHMENT.MAX_IMAGE_SIZE_BYTES / 2 + 1)
    const drafts = [draft('main', 'text', [image('one'), image('two')])]
    for (const attachmentId of ['one', 'two']) {
      await invoke('session-pop-out:sync-drafts', asSender(window), {
        sessionId: SESSION,
        handover: handover(drafts, [{ attachmentId, mimeType: 'image/png', bytes }]),
        final: false,
      })
    }

    const kept = harness.controller.readDrafts({ sessionId: SESSION })
    // Compared by size: matching 50 MiB element by element would take minutes.
    expect(kept?.previews.map((each) => [each.attachmentId, each.bytes.byteLength])).toEqual([
      ['one', bytes.byteLength],
    ])
  })

  it('accepts a handover at its limits together', async () => {
    const atLimit = handover([
      draft('main', 'x'.repeat(SESSION_INPUT_LIMITS.persistedTextBytes / 2), images(64, 'a')),
      draft('node:n', 'x'.repeat(SESSION_INPUT_LIMITS.persistedTextBytes / 2), images(64, 'b')),
      ...Array.from({ length: 2 }, (_, i) => draft(`node:${String(i)}`, '', images(64, `c${i}`))),
    ])
    expect(atLimit.drafts.flatMap((each) => each.attachments)).toHaveLength(
      SESSION_DRAFT_HANDOVER_LIMITS.attachments,
    )

    await expect(
      invoke('session-pop-out:open', fromMain(), { sessionId: SESSION, drafts: atLimit }),
    ).resolves.toEqual({ sessionId: SESSION })
  })
})
