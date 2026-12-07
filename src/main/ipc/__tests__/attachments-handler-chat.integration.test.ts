import { beforeEach, describe, expect, it } from 'vitest'
import os from 'node:os'
import {
  hostOperation,
  prepareAttachmentsMock,
  registerFile,
  resetAttachmentHandlerMocks,
} from './attachments-handler.test-harness'

describe('attaching files in a Chat', () => {
  beforeEach(async () => {
    await resetAttachmentHandlerMocks()
  })

  it('prepares a file of any type with no project, as a copy-only file the reader refused', async () => {
    registerFile('/Users/me/Documents/budget.xlsx', Buffer.from('cells'))
    registerFile('/Users/me/Documents/notes.txt', 'Rent is due on the 3rd')

    const prepared = await (
      await hostOperation('attachments:prepare-for-chat')
    )(['/Users/me/Documents/budget.xlsx', '/Users/me/Documents/notes.txt'])

    expect(prepared).toEqual([
      expect.objectContaining({ kind: 'file', name: 'budget.xlsx', extractedText: '' }),
      expect.objectContaining({ kind: 'text', extractedText: 'Rent is due on the 3rd' }),
    ])
    // The Host resolves paths against its own home folder, not the window's.
    expect(prepareAttachmentsMock).toHaveBeenCalledWith(
      expect.objectContaining({ baseDirectory: os.homedir(), forChat: true }),
    )
  })

  it('refuses more files than a message carries', async () => {
    const prepare = await hostOperation('attachments:prepare-for-chat')

    await expect(prepare(['1', '2', '3', '4', '5', '6'])).rejects.toThrow(
      'Attachment paths must be a list of at most 5 file paths.',
    )
  })
})
