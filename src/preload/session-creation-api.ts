import { invoke } from './electron-transport'

/**
 * Starting a Session: in a project, as a Chat with no project (ADR 0076), or from another; and
 * moving a Chat into a project, where it goes on as a Session of that project.
 */
export const sessionCreationApi = {
  createSession: invoke('sessions:create'),
  createChat: invoke('sessions:create-chat'),
  moveChatToProject: invoke('sessions:move-to-project'),
  forkSessionToNew: invoke('sessions:fork-to-new'),
  cloneSessionToNew: invoke('sessions:clone-to-new'),
}
