import { invoke } from './electron-transport'

/**
 * Bounded Session reads (v1 performance, B5), the capped Chat folder reads (ADR 0076), the notes
 * Sessions saved and a Session's note changes with their Undo and Restore (#622), and the batched
 * account read, kept beside api.ts for its line budget.
 */
export const sessionDataApi = {
  listTurnDiffFiles: invoke('sessions:turn-diff-files:list'),
  searchSessionTree: invoke('sessions:search-tree'),
  getChatFolderContents: invoke('sessions:chat-folder-contents'),
  getChatFolderFiles: invoke('sessions:chat-folder-files'),
  countOwnedChatFolders: invoke('sessions:owned-chat-folder-count'),
  listSessionSavedNotes: invoke('sessions:list-saved-notes'),
  getAuthAccountInfos: invoke('auth:get-account-infos'),
  getSessionNoteChangeState: invoke('sessions:note-change-state'),
  revertSessionNoteChange: invoke('sessions:revert-note-change'),
}
