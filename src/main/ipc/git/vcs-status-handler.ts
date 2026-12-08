import { hostHandle } from '../typed-ipc'

export function registerGitVcsStatusHandlers() {
  hostHandle('git:vcs-status:local')
  hostHandle('git:vcs-status:remote')
}
