import type { SessionDetail } from '@shared/types/session'
import type { Element } from 'hast'
import { createContext, type ReactNode, useContext } from 'react'
import { codeBlockSourceProps } from '@/features/chat/lib/transcript-quote-source-lines'
import { runSessionTerminalCommand, terminalOwnerContext } from '@/features/terminal'
import {
  hastPreCodeText,
  isClosedCodeFence,
  isRunnableShellLanguage,
} from '@/shared/lib/runnable-shell-command'
import { fencedCodeLanguage } from '@/shared/lib/syntax/markdown-components'
import { isPopOutWindow } from '@/shared/lib/window-role'
import { CodeBlock } from './CodeBlock'

/** Runs a validated shell command in the Session terminal; returns true when queued. */
export type ChatRunShellCommand = (command: string) => boolean

const ChatShellCommandContext = createContext<ChatRunShellCommand | null>(null)
const SettledMarkdownSourceContext = createContext<string | null>(null)

export function ChatShellCommandProvider({
  onRunCommand,
  children,
}: {
  readonly onRunCommand: ChatRunShellCommand | null
  readonly children: ReactNode
}) {
  return <ChatShellCommandContext value={onRunCommand}>{children}</ChatShellCommandContext>
}

export function useChatRunShellCommand() {
  return useContext(ChatShellCommandContext)
}

/**
 * Keeps the context callback memoized strictly on the primitive `(ownerKey, cwd)` pair so
 * `SessionDetail` object refreshes during streaming never churn consumers.
 */
function BoundSessionShellCommandProvider({
  ownerKey,
  cwd,
  children,
}: {
  readonly ownerKey: string | null
  readonly cwd: string | null
  readonly children: ReactNode
}) {
  const onRunCommand: ChatRunShellCommand | null =
    ownerKey !== null && cwd !== null
      ? (command: string) =>
          runSessionTerminalCommand({
            ownerKey,
            cwd,
            command,
            reuseIdle: true,
          }) !== null
      : null
  return <ChatShellCommandProvider onRunCommand={onRunCommand}>{children}</ChatShellCommandProvider>
}

/**
 * Provides the settled-transcript shell command runner for the active Session, or `null` when no
 * Session terminal is available (pop-out window, archived Session, or no Working path).
 */
export function SessionChatShellCommandProvider({
  session,
  projectPath,
  children,
}: {
  readonly session: SessionDetail | null
  readonly projectPath: string | null
  readonly children: ReactNode
}) {
  const terminalOwner = terminalOwnerContext(session, projectPath)
  const canRun =
    !isPopOutWindow() &&
    session !== null &&
    !session.archived &&
    terminalOwner.ownerKey.length > 0 &&
    terminalOwner.defaultCwd !== null
  return (
    <BoundSessionShellCommandProvider
      ownerKey={canRun ? terminalOwner.ownerKey : null}
      cwd={canRun ? terminalOwner.defaultCwd : null}
    >
      {children}
    </BoundSessionShellCommandProvider>
  )
}

export function SettledMarkdownRunProvider({
  markdown,
  children,
}: {
  readonly markdown: string
  readonly children: ReactNode
}) {
  return <SettledMarkdownSourceContext value={markdown}>{children}</SettledMarkdownSourceContext>
}

/** A settled fenced code block that checks fence closure before offering Run in terminal. */
export function SettledFencedCodeBlock({
  children,
  node,
}: {
  children?: ReactNode
  // explicit undefined: react-markdown's ExtraProps types node as Element | undefined
  node?: Element | undefined
}) {
  const markdown = useContext(SettledMarkdownSourceContext)
  const onRunCommand = useChatRunShellCommand()
  const language = fencedCodeLanguage(children)
  const canRun =
    markdown !== null &&
    onRunCommand !== null &&
    isRunnableShellLanguage(language) &&
    isClosedCodeFence(node, markdown, hastPreCodeText(node))
  return (
    <CodeBlock
      {...(language === undefined ? {} : { language })}
      {...codeBlockSourceProps(node)}
      {...(canRun ? { onRunCommand } : {})}
      highlight
    >
      {children}
    </CodeBlock>
  )
}
