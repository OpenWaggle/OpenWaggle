import { invoke } from './electron-transport'

/** Starting a Session: in a project, as a Chat with no project (ADR 0075), or from another. */
export const sessionCreationApi = {
  createSession: invoke('sessions:create'),
  createChat: invoke('sessions:create-chat'),
  forkSessionToNew: invoke('sessions:fork-to-new'),
  cloneSessionToNew: invoke('sessions:clone-to-new'),
}
