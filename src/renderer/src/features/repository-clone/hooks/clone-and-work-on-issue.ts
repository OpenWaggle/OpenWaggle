import type { SourceControlRepositoryIdentity } from '@shared/types/change-request'
import type { RepositoryCloneResult } from '@shared/types/repository-clone'
import { api } from '@/shared/lib/ipc'
import { ipcFailureMessage } from '@/shared/lib/ipc-error-message'
import type { CloneWorkOnOutcome } from './clone-work-on-types'

function isRepositoryCloneResult(value: unknown): value is RepositoryCloneResult {
  if (typeof value !== 'object' || value === null || !('ok' in value)) return false
  return value.ok === true ? 'projectPath' in value : 'code' in value && 'message' in value
}

interface CloneAndWorkOnIssueInput {
  readonly operationId: string
  readonly url: string
  readonly parentDirectory: string
  readonly folderName: string
  readonly repository: SourceControlRepositoryIdentity
  /** Called once the repository is a project, before the Session starts: the clone can no longer be cancelled. */
  readonly onCloned: () => void
}

/**
 * Work on this for an issue from a repository that is not a project yet: the Host clones it
 * (`clone`, which adds the folder as a project), then starts the issue's Session in it. The
 * answer has the shape of the pull request's one-call `clone-and-work-on`.
 */
export async function cloneAndWorkOnIssue(input: CloneAndWorkOnIssueInput) {
  const { url, onCloned, ...destination } = input
  const cloned = await api.repositoryClone({ action: 'clone', ...destination })
  if (!isRepositoryCloneResult(cloned)) {
    throw new Error('OpenWaggle received an unexpected answer while cloning.')
  }
  if (!cloned.ok) {
    const failed: CloneWorkOnOutcome = {
      status: 'clone-failed',
      code: cloned.code,
      message: cloned.message,
    }
    return failed
  }
  onCloned()
  // The repository is a project now: a Host that fails here is a refusal of the Session, not of
  // the clone, so the dialog says the clone worked and the issue's page reads the new project.
  const started = await api.workOnIssue({ url }).catch((cause: unknown) => {
    const refused = {
      status: 'refused' as const,
      message: `The repository was cloned and added as a project, but the Session could not start: ${ipcFailureMessage(cause, 'the Host did not answer')}. Try Work on this again.`,
    }
    return refused
  })
  if (started.status === 'refused') {
    const refused: CloneWorkOnOutcome = {
      status: 'work-on-refused',
      message: started.message,
      projectPath: cloned.projectPath,
    }
    return refused
  }
  const result: CloneWorkOnOutcome = {
    status: 'started',
    sessionId: started.sessionId,
    projectPath: started.projectPath,
    ...(started.warning === undefined ? {} : { warning: started.warning }),
  }
  return result
}
