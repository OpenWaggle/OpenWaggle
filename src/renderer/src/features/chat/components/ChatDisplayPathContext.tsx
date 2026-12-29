import { createContext, type ReactNode, useContext } from 'react'
import {
  formatDisplayPath,
  formatDisplayPathsInText,
  workspaceRelativePath,
} from '@/shared/lib/display-path'
import { formatDisplayPathsInMarkdown } from '@/shared/lib/display-path-markdown'

const WORKSPACE_FILE_HOVER_PREFETCH_DELAY_MS = 60

let hoverPrefetchTimer: number | null = null

function clearHoverPrefetchTimer() {
  if (hoverPrefetchTimer !== null) {
    window.clearTimeout(hoverPrefetchTimer)
    hoverPrefetchTimer = null
  }
}

const ChatProjectPathContext = createContext<string | null>(null)
const ChatWorktreePathContext = createContext<string | null>(null)
/** The root the workspace file view resolves relative paths against. */
const ChatWorkingPathContext = createContext<string | null>(null)
type ChatOpenWorkspaceFile = (relativePath: string, line?: number | null) => void
const ChatOpenWorkspaceFileContext = createContext<ChatOpenWorkspaceFile | null>(null)
type ChatPrefetchWorkspaceFile = (relativePath: string) => void
const ChatPrefetchWorkspaceFileContext = createContext<ChatPrefetchWorkspaceFile | null>(null)

export function ChatPrefetchWorkspaceFileProvider({
  onPrefetchWorkspaceFile = null,
  children,
}: {
  readonly onPrefetchWorkspaceFile?: ChatPrefetchWorkspaceFile | null
  readonly children: ReactNode
}) {
  return (
    <ChatPrefetchWorkspaceFileContext value={onPrefetchWorkspaceFile}>
      {children}
    </ChatPrefetchWorkspaceFileContext>
  )
}

function useChatDisplayRoots() {
  const projectPath = useContext(ChatProjectPathContext)
  const worktreePath = useContext(ChatWorktreePathContext)
  return [worktreePath, projectPath].filter((root): root is string => root !== null)
}

export function ChatDisplayPathProvider({
  projectPath,
  worktreePath,
  workingPath,
  onOpenWorkspaceFile = null,
  onPrefetchWorkspaceFile,
  children,
}: {
  readonly projectPath: string | null
  readonly worktreePath: string | null
  /** Tool paths open only under this root; with none, no tool path is openable. */
  readonly workingPath: string | null
  readonly onOpenWorkspaceFile?: ChatOpenWorkspaceFile | null
  readonly onPrefetchWorkspaceFile?: ChatPrefetchWorkspaceFile | null
  readonly children: ReactNode
}) {
  const inheritedPrefetch = useContext(ChatPrefetchWorkspaceFileContext)
  const effectivePrefetch =
    onPrefetchWorkspaceFile === undefined ? inheritedPrefetch : onPrefetchWorkspaceFile
  return (
    <ChatProjectPathContext value={projectPath}>
      <ChatWorktreePathContext value={worktreePath}>
        <ChatWorkingPathContext value={workingPath}>
          <ChatOpenWorkspaceFileContext value={onOpenWorkspaceFile}>
            <ChatPrefetchWorkspaceFileContext value={effectivePrefetch}>
              {children}
            </ChatPrefetchWorkspaceFileContext>
          </ChatOpenWorkspaceFileContext>
        </ChatWorkingPathContext>
      </ChatWorktreePathContext>
    </ChatProjectPathContext>
  )
}

export function useChatOpenWorkspaceFile() {
  return useContext(ChatOpenWorkspaceFileContext)
}

/**
 * Warms the workspace file panel chunk and file read on hover (short debounce) or press/focus so
 * clicking a file mention in chat opens without waiting on a lazy chunk or cold file IPC.
 */
export function useWorkspaceFileLinkPrefetch(relativePath: string | null) {
  const prefetch = useContext(ChatPrefetchWorkspaceFileContext)

  function prefetchNow() {
    clearHoverPrefetchTimer()
    if (relativePath !== null && prefetch !== null) prefetch(relativePath)
  }

  function onPointerEnter() {
    if (relativePath === null || prefetch === null) return
    clearHoverPrefetchTimer()
    hoverPrefetchTimer = window.setTimeout(() => {
      hoverPrefetchTimer = null
      prefetch(relativePath)
    }, WORKSPACE_FILE_HOVER_PREFETCH_DELAY_MS)
  }

  return {
    onPointerEnter,
    onPointerLeave: clearHoverPrefetchTimer,
    onPointerDown: prefetchNow,
    onFocus: prefetchNow,
  }
}

export function useChatDisplayText(text: string) {
  return formatDisplayPathsInText(text, useChatDisplayRoots())
}

export function useChatDisplayPath(path: string) {
  return formatDisplayPath(path, useChatDisplayRoots())
}

export function useChatDisplayPathFormatter() {
  const roots = useChatDisplayRoots()
  return (path: string) => formatDisplayPath(path, roots)
}

export function useChatDisplayMarkdown(markdown: string) {
  return formatDisplayPathsInMarkdown(markdown, useChatDisplayRoots())
}

/**
 * The path of a tool's file path inside the Session's working root, or null when the
 * file view cannot open it there. Only the working root counts: in a worktree Session
 * a path under the project root names a different file than the worktree copy.
 */
export function useChatWorkspaceRelativePath(path: string) {
  return workspaceRelativePath(path, useContext(ChatWorkingPathContext))
}

export function useChatDisplayMarkdownFormatter() {
  const roots = useChatDisplayRoots()
  return (markdown: string) => formatDisplayPathsInMarkdown(markdown, roots)
}

export function useChatDisplayTextFormatter() {
  const roots = useChatDisplayRoots()
  return (text: string) => formatDisplayPathsInText(text, roots)
}
