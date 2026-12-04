import { invoke } from './electron-transport'

/**
 * Bounded Session reads (v1 performance, B5), the capped Chat folder reads (ADR 0075) and the
 * batched account read, kept beside api.ts for its line budget.
 */
export const sessionDataApi = {
  listTurnDiffFiles: invoke('sessions:turn-diff-files:list'),
  searchSessionTree: invoke('sessions:search-tree'),
  getChatFolderContents: invoke('sessions:chat-folder-contents'),
  getChatFolderFiles: invoke('sessions:chat-folder-files'),
  countOwnedChatFolders: invoke('sessions:owned-chat-folder-count'),
  getAuthAccountInfos: invoke('auth:get-account-infos'),
}
