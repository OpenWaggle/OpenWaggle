import type { SessionId } from '@shared/types/brand'
import { type RegisteredRouter, useRouter } from '@tanstack/react-router'
import { useId, useState } from 'react'
import { createPortal } from 'react-dom'
import { useSessionStore } from '@/features/sessions/state'
import { usePreferencesStore } from '@/features/settings/state'
import { projectName } from '@/shared/lib/format'
import { api } from '@/shared/lib/ipc'
import { ipcFailureMessage } from '@/shared/lib/ipc-error-message'
import { Button } from '@/shared/ui/Button'
import { ModalDialog } from '@/shared/ui/ModalDialog'
import { Select } from '@/shared/ui/Select'
import { useSidebarViewStore } from '../state/sidebar-view-store'

/**
 * The projects OpenWaggle knows, as the sidebar lists them: the recent ones first, then any other
 * project a loaded Session works in. The Session Host accepts the same: a recent project, or one
 * with a Session or Workspace (ADR 0075).
 */
function useKnownProjects() {
  const recentProjects = usePreferencesStore((state) => state.settings.recentProjects)
  const displayNames = usePreferencesStore((state) => state.settings.projectDisplayNames)
  const sessions = useSessionStore((state) => state.sessions)
  const paths = [
    ...new Set([
      ...recentProjects,
      ...sessions.flatMap((session) => (session.projectPath ? [session.projectPath] : [])),
    ]),
  ]
  return paths.map((path) => ({ path, label: displayNames[path]?.trim() || projectName(path) }))
}

/**
 * A file open in the Files panel without a root is read from the Session's folder, which the move
 * makes the project's. Naming the Chat folder keeps a Chat file open across the move (ADR 0075).
 */
function keepChatFileOpen(router: RegisteredRouter, sessionId: SessionId, chatFolderPath: string) {
  const { pathname, search } = router.state.location
  if (pathname !== `/sessions/${String(sessionId)}`) return
  if (search.panel !== 'file' || !search.filePath || search.fileRoot) return
  void router.navigate({
    to: '/sessions/$sessionId',
    params: { sessionId: String(sessionId) },
    search: (previous) => ({ ...previous, fileRoot: chatFolderPath }),
    replace: true,
  })
}

/**
 * Asks which project a Chat moves to (ADR 0075). The move is one way and copies nothing, so the
 * dialog says where the next message runs and where the Chat's files stay.
 */
export function MoveChatToProjectDialog(props: {
  readonly sessionId: SessionId
  readonly title: string
  readonly onClose: () => void
}) {
  const titleId = useId()
  const projectId = useId()
  const projects = useKnownProjects()
  const [chosen, setChosen] = useState<string | null>(null)
  const [moving, setMoving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const projectPath = chosen ?? projects[0]?.path ?? null
  const router = useRouter()

  async function move() {
    if (projectPath === null) return
    setMoving(true)
    setError(null)
    const chatFolderPath = useSessionStore
      .getState()
      .sessions.find((session) => session.id === props.sessionId)?.chatFolderPath
    try {
      await api.moveChatToProject(props.sessionId, projectPath)
      if (chatFolderPath) keepChatFileOpen(router, props.sessionId, chatFolderPath)
      useSidebarViewStore.getState().setProjectExpanded(projectPath, true)
      void useSessionStore.getState().loadSessions()
      props.onClose()
    } catch (cause) {
      setError(ipcFailureMessage(cause, 'The chat could not be moved.'))
      setMoving(false)
    }
  }

  return createPortal(
    // The row it opens from has its own context menu; a right-click here is the dialog's.
    <div onContextMenu={(event) => event.stopPropagation()}>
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
    </div>,
    document.body,
  )
}
