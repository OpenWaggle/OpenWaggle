import { createContext, type ReactNode, useContext } from 'react'
import {
  formatDisplayPath,
  formatDisplayPathsInText,
  workspaceRelativePath,
} from '@/shared/lib/display-path'
import { formatDisplayPathsInMarkdown } from '@/shared/lib/display-path-markdown'

const ChatProjectPathContext = createContext<string | null>(null)
const ChatWorktreePathContext = createContext<string | null>(null)
/** The root the workspace file view resolves relative paths against. */
const ChatWorkingPathContext = createContext<string | null>(null)
type ChatOpenWorkspaceFile = (relativePath: string, line?: number | null) => void
const ChatOpenWorkspaceFileContext = createContext<ChatOpenWorkspaceFile | null>(null)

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
  children,
}: {
  readonly projectPath: string | null
  readonly worktreePath: string | null
  /** Tool paths open only under this root; with none, no tool path is openable. */
  readonly workingPath: string | null
  readonly onOpenWorkspaceFile?: ChatOpenWorkspaceFile | null
  readonly children: ReactNode
}) {
  return (
    <ChatProjectPathContext value={projectPath}>
      <ChatWorktreePathContext value={worktreePath}>
        <ChatWorkingPathContext value={workingPath}>
          <ChatOpenWorkspaceFileContext value={onOpenWorkspaceFile}>
            {children}
          </ChatOpenWorkspaceFileContext>
        </ChatWorkingPathContext>
      </ChatWorktreePathContext>
    </ChatProjectPathContext>
  )
}

export function useChatOpenWorkspaceFile() {
  return useContext(ChatOpenWorkspaceFileContext)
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
