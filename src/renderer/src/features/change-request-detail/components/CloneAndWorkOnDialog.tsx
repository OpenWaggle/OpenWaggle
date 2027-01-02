import type { ChangeRequestPageDetail } from '@shared/types/change-request-page'
import { changeRequestNumberText } from '@shared/utils/source-control-presentation'
import { useQueryClient } from '@tanstack/react-query'
import { providerName } from '@/features/change-request-inspector/components'
import { CloneWorkOnDialog, type StartedCloneSession } from '@/features/repository-clone/components'
import { changeRequestPageKeys } from '@/queries/change-request-page-keys'

interface CloneAndWorkOnDialogProps {
  readonly page: ChangeRequestPageDetail
  readonly onClose: () => void
  readonly onStarted: (result: StartedCloneSession) => void
  readonly onWorkOnRefused: (message: string) => void
}

/**
 * The repository-clone feature's "Clone and work on this" dialog for a request whose repository
 * is not yet a project (#702 story 69): the Host clones it and starts the Session on the request's
 * branch in one call.
 */
export function CloneAndWorkOnDialog({
  page,
  onClose,
  onStarted,
  onWorkOnRefused,
}: CloneAndWorkOnDialogProps) {
  const queryClient = useQueryClient()
  const { repository, number, url, headRef } = page.detail
  const onProjectAdded = () => {
    void queryClient.invalidateQueries({ queryKey: changeRequestPageKeys.lists })
    void queryClient.invalidateQueries({ queryKey: changeRequestPageKeys.linkedSessionsRoot })
    void queryClient.invalidateQueries({ queryKey: changeRequestPageKeys.requestReads(url) })
  }
  return (
    <CloneWorkOnDialog
      subject={{ kind: 'change-request', repository, url }}
      site={providerName(repository.provider, url)}
      reference={changeRequestNumberText(repository.provider, number)}
      detail={headRef}
      onProjectAdded={onProjectAdded}
      onClose={onClose}
      onStarted={onStarted}
      onWorkOnRefused={onWorkOnRefused}
    />
  )
}
