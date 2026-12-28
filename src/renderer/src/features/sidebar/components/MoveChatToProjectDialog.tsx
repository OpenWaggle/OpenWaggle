import type { SessionId } from '@shared/types/brand'
import type { SessionSummary } from '@shared/types/session'
import { useId, useState } from 'react'
import { usePreferencesStore } from '@/features/settings/state'
import { projectName } from '@/shared/lib/format'
import { api } from '@/shared/lib/ipc'
import { ipcFailureMessage } from '@/shared/lib/ipc-error-message'
import { Button } from '@/shared/ui/Button'
import { ModalDialog } from '@/shared/ui/ModalDialog'
import { Select } from '@/shared/ui/Select'
import { RowMenuDialogPortal } from './RowMenuDialogPortal'

/**
 * The projects OpenWaggle knows, as the sidebar lists them: the recent ones first, then any other
 * project a loaded Session works in. The Session Host accepts the same: a recent project, or one
 * with a Session or Workspace (ADR 0076).
 */
function useKnownProjects(sessions: readonly SessionSummary[]) {
  const recentProjects = usePreferencesStore((state) => state.settings.recentProjects)
  const displayNames = usePreferencesStore((state) => state.settings.projectDisplayNames)
  const paths = [
    ...new Set([
      ...recentProjects,
      ...sessions.flatMap((session) => (session.projectPath ? [session.projectPath] : [])),
    ]),
  ]
  return paths.map((path) => ({ path, label: displayNames[path]?.trim() || projectName(path) }))
}

/**
 * Asks which project a Chat moves to (ADR 0076). The move is one way and copies nothing, so the
 * dialog says where the next message runs and where the Chat's files stay.
 *
 * It loads on first use (`SessionChatMoveMenu`), so the sessions come in as props and `onMoved`
 * shows the Chat where it went: importing the router, the sidebar's store or the sessions' here
 * would split each into a chunk of its own in the first load.
 */
export function MoveChatToProjectDialog(props: {
  readonly sessionId: SessionId
  readonly title: string
  readonly sessions: readonly SessionSummary[]
  /** The Chat is in `projectPath` now; `chatFolderPath` is the folder it had before. */
  readonly onMoved: (projectPath: string, chatFolderPath: string | undefined) => void
  readonly onClose: () => void
}) {
  const titleId = useId()
  const projectId = useId()
  const projects = useKnownProjects(props.sessions)
  const [chosen, setChosen] = useState<string | null>(null)
  const [moving, setMoving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const projectPath = chosen ?? projects[0]?.path ?? null

  async function move() {
    if (projectPath === null) return
    setMoving(true)
    setError(null)
    const chatFolderPath = props.sessions.find(
      (session) => session.id === props.sessionId,
    )?.chatFolderPath
    try {
      await api.moveChatToProject(props.sessionId, projectPath)
      props.onMoved(projectPath, chatFolderPath ?? undefined)
      props.onClose()
    } catch (cause) {
      setError(ipcFailureMessage(cause, 'The chat could not be moved.'))
      setMoving(false)
    }
  }

  return (
    <RowMenuDialogPortal>
      <ModalDialog
        labelledBy={titleId}
        onClose={props.onClose}
        dismissible={!moving}
        className="max-w-95"
      >
        <form
          className="p-5"
          onSubmit={(event) => {
            event.preventDefault()
            void move()
          }}
        >
          <h2 id={titleId} className="text-sm font-semibold text-text-primary">
            {`Move "${props.title}" to a project`}
          </h2>
          <p className="mt-1.5 text-xs leading-5 text-text-secondary">
            The next message runs in the project&apos;s folder, with its instructions and settings.
            Files from this chat stay in its folder.
          </p>
          {projects.length === 0 ? (
            <p className="mt-4 text-xs text-text-tertiary">
              Open a project in OpenWaggle first, then move this chat to it.
            </p>
          ) : (
            <div className="mt-4 flex items-center gap-3">
              <label htmlFor={projectId} className="text-xs text-text-secondary">
                Project
              </label>
              <Select
                id={projectId}
                className="min-w-0 flex-1"
                value={projectPath ?? ''}
                disabled={moving}
                onChange={(event) => setChosen(event.target.value)}
              >
                {projects.map((project) => (
                  <option key={project.path} value={project.path} title={project.path}>
                    {project.label}
                  </option>
                ))}
              </Select>
            </div>
          )}
          {error ? (
            <p role="alert" className="mt-3 text-xs text-error-text">
              {error}
            </p>
          ) : null}
          <div className="mt-5 flex justify-end gap-2">
            <Button variant="ghost" size="sm" disabled={moving} onClick={props.onClose}>
              Cancel
            </Button>
            <Button
              type="submit"
              variant="primary"
              size="sm"
              disabled={moving || projectPath === null}
            >
              Move
            </Button>
          </div>
        </form>
      </ModalDialog>
    </RowMenuDialogPortal>
  )
}
