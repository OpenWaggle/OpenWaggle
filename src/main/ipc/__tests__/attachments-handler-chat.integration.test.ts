import { beforeEach, describe, expect, it } from 'vitest'
import {
  dispatchLocalSessionCommandMock,
  loadAttachmentHandlers,
  registeredHandler,
  registerFile,
  resetAttachmentHandlerMocks,
} from './attachments-handler.test-harness'

describe('attaching files in a Chat', () => {
  let registerAttachmentHandlers: Awaited<
    ReturnType<typeof loadAttachmentHandlers>
  >['registerAttachmentHandlers']

  beforeEach(async () => {
    resetAttachmentHandlerMocks()
    ;({ registerAttachmentHandlers } = await loadAttachmentHandlers())
  })

  it('prepares a file of any type with no project, as a copy-only file the reader refused', async () => {
    registerFile('/Users/me/Documents/budget.xlsx', Buffer.from('cells'))
    registerFile('/Users/me/Documents/notes.txt', 'Rent is due on the 3rd')

    registerAttachmentHandlers()
    const prepared = await registeredHandler('attachments:prepare-for-chat')?.({}, [
      '/Users/me/Documents/budget.xlsx',
      '/Users/me/Documents/notes.txt',
    ])

    expect(prepared).toEqual([
      expect.objectContaining({ kind: 'file', name: 'budget.xlsx', extractedText: '' }),
      expect.objectContaining({ kind: 'text', extractedText: 'Rent is due on the 3rd' }),
    ])
    expect(dispatchLocalSessionCommandMock).toHaveBeenCalledWith(
      expect.objectContaining({
        payload: expect.objectContaining({
          request: expect.objectContaining({ forChat: true }),
        }),
      }),
    )
  })

  it('refuses more files than a message carries', async () => {
    registerAttachmentHandlers()
    const handler = registeredHandler('attachments:prepare-for-chat')

    await expect(handler?.({}, ['1', '2', '3', '4', '5', '6'])).rejects.toThrow(
      'Attachment paths must be a list of at most 5 file paths.',
    )
  })
})
