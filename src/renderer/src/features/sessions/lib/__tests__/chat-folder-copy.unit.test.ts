import { SessionId } from '@shared/types/brand'
import { describe, expect, it } from 'vitest'
import { chatFolderFate, keptChatFoldersNotice } from '../chat-folder-copy'

const FOLDER = '/Users/me/.openwaggle/chats/2026-11-12-split-the-rent-chat0001'

function contents(fileCount: number | null, fileCountCapped = false) {
  return { path: FOLDER, fileCount, fileCountCapped }
}

describe('What the delete dialog says happens to a Chat folder', () => {
  it('names how many files go to the Trash with it', () => {
    expect(chatFolderFate(contents(3))).toBe('Its folder, with 3 files, moves to the Trash.')
    expect(chatFolderFate(contents(1))).toBe('Its folder, with 1 file, moves to the Trash.')
    expect(chatFolderFate(contents(0))).toBe('Its empty folder moves to the Trash.')
    expect(chatFolderFate(contents(12_500))).toBe(
      'Its folder, with 12,500 files, moves to the Trash.',
    )
  })

  it('does not pretend to know the count of a very large folder', () => {
    expect(chatFolderFate(contents(10_000, true))).toBe(
      'Its folder, with more than 10,000 files, moves to the Trash.',
    )
  })

  it('says when the folder is already gone', () => {
    expect(chatFolderFate(contents(null))).toBe('Its folder is already gone.')
  })

  it('still says the folder moves to the Trash before the count arrives', () => {
    expect(chatFolderFate(undefined)).toBe('Its folder moves to the Trash.')
  })

  it('says the folder stays when the Session owns none', () => {
    expect(chatFolderFate(null)).toBe('The folder it works in belongs to another chat and stays.')
  })
})

describe('What the person is told when a Chat folder stayed', () => {
  it('says where the one folder is', () => {
    expect(keptChatFoldersNotice([{ sessionId: SessionId('chat-1'), path: FOLDER }])).toBe(
      `The chat was deleted, but its folder could not be moved to the Trash. It is still at ${FOLDER}.`,
    )
  })

  it('counts the folders and names the first', () => {
    expect(
      keptChatFoldersNotice([
        { sessionId: SessionId('chat-1'), path: FOLDER },
        { sessionId: SessionId('chat-2'), path: '/elsewhere' },
      ]),
    ).toBe(
      `2 chat folders could not be moved to the Trash and stayed where they were, such as ${FOLDER}.`,
    )
  })

  it('says nothing when every folder went', () => {
    expect(keptChatFoldersNotice([])).toBeNull()
  })
})
