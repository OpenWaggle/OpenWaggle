import { noticeTerminalsInDoubtRefusal } from '../desktop-native-admission'
import { sessionPopOutRemovalHooks } from './session-removal-pop-out-hooks'
import { hostHandle } from './typed-ipc'

/** A removal the Host may refuse for terminals in doubt shows the paused-tools notice again. */
const removal = { onRemoteFailure: noticeTerminalsInDoubtRefusal }

export function registerSessionDetailsHandlers() {
  hostHandle('sessions:get-detail')
  hostHandle('sessions:turn-checkpoints:list')
  hostHandle('sessions:turn-diff:get')
  hostHandle('sessions:turn-diff-files:get')
  hostHandle('sessions:turn-diff-files:list')
  hostHandle('sessions:pins:list')
  hostHandle('sessions:pins:pin')
  hostHandle('sessions:pins:unpin')
  hostHandle('sessions:pins:move')
  hostHandle('sessions:create')
  hostHandle('sessions:create-chat')
  hostHandle('sessions:move-to-project')
  hostHandle('sessions:fork-to-new')
  hostHandle('sessions:clone-to-new')
  hostHandle('sessions:dismiss-interrupted-run')
  hostHandle('sessions:chat-folder-contents')
  hostHandle('sessions:chat-folder-files')
  hostHandle('sessions:owned-chat-folder-count')
  hostHandle('sessions:list-saved-notes')
  hostHandle('sessions:delete', { ...removal, ...sessionPopOutRemovalHooks.delete })
  hostHandle('sessions:begin-project-removal', removal)
  hostHandle('sessions:archive', { ...removal, ...sessionPopOutRemovalHooks.archive })
  hostHandle('sessions:unarchive')
  hostHandle('sessions:update-title')
  hostHandle('sessions:set-authorization-mode')
  hostHandle('sessions:regenerate-title')
  hostHandle('sessions:set-model')
  hostHandle('sessions:set-thinking-level')
  hostHandle('sessions:get-default-thinking-level')
  hostHandle('sessions:set-default-thinking-level')
}
