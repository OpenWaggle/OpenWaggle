import type { ChatFolderFiles } from '@shared/types/chat-folder'
import { useQuery } from '@tanstack/react-query'
import { Copy, File, FolderOpen, Paperclip } from 'lucide-react'
import { useEffect, useEffectEvent, useId, useState } from 'react'
import { useChatStore } from '@/features/chat/state'
import { chatFolderFilesQueryOptions } from '@/queries/chat-folder-files'
import { api } from '@/shared/lib/ipc'
import { Button } from '@/shared/ui/Button'
import { MENU_SECTION_LABEL_CLASS } from '@/shared/ui/menu-styles'
import { Popover } from '@/shared/ui/Popover'
import { useUIStore } from '@/shell/ui-store'
// Through the hooks index, like every other reader: imported directly, the hook got a chunk
// apart from the index.
import { useOpenWorkspaceFile } from '../hooks'
import { retainWorkspaceFileWatch } from '../lib/workspace-file-watch-registry'

/**
 * Refreshes the listing whenever a file in the folder changes, while the button is shown. It reads
 * the folder once more when the watch is ready: a new Chat's first message copies its attachments
 * while the first read and the watch are both on their way, and a copy that lands in between sends
 * no change.
 */
function useChatFolderWatch(folder: string | null, refresh: () => void) {
  const onChange = useEffectEvent(refresh)
  useEffect(() => {
    if (folder === null) return
    let held = true
    const watch = retainWorkspaceFileWatch(folder, () => onChange())
    // A folder that cannot be watched still lists; the next open of the popover reads it again.
    watch.ready.then(
      () => {
        if (held) onChange()
      },
      () => undefined,
    )
    return () => {
      held = false
      watch.release()
    }
  }, [folder])
}

/** The Chat folder the open Session works in or owns, read again as files change (ADR 0076). */
function useActiveChatFolderFiles() {
  const session = useChatStore((state) => state.activeSession)
  const binding = session ? (session.chatFolderPath ?? session.projectPath) : null
  const query = useQuery(chatFolderFilesQueryOptions(session?.id ?? null, binding))
  useChatFolderWatch(query.data?.path ?? null, () => void query.refetch())
  return { files: query.data ?? null, refetch: query.refetch }
}

function countLabel(files: ChatFolderFiles) {
  const count = files.fileCount.toLocaleString()
  return files.fileCountCapped ? `${count}+` : count
}

function moreFilesLabel(files: ChatFolderFiles) {
  const more = files.fileCount - files.addedByYou.length - files.madeHere.length
  // A listing cut short knows only a lower bound: by the file limit the folder holds more, but by
  // the folders or entries it may read, the unread part may hold no file at all.
  if (files.fileCountCapped) {
    return more > 0
      ? `At least ${more.toLocaleString()} more files`
      : 'Some files may not be listed'
  }
  if (more <= 0) return null
  return more === 1 ? '1 more file' : `${more.toLocaleString()} more files`
}

function FileRow({ path, onOpen }: { readonly path: string; readonly onOpen: () => void }) {
  const slash = path.lastIndexOf('/')
  return (
    <Button
      variant="unstyled"
      title={path}
      onClick={onOpen}
      className="flex min-h-8 w-full items-center gap-2 rounded-md px-2.5 py-1 text-left text-sm text-text-secondary transition-colors hover:bg-bg-hover hover:text-text-primary"
    >
      <File aria-hidden="true" className="size-3.5 shrink-0 text-text-tertiary" />
      <span className="min-w-0 flex-1 truncate">
        {slash === -1 ? null : (
          <span className="text-text-tertiary">{path.slice(0, slash + 1)}</span>
        )}
        {path.slice(slash + 1)}
      </span>
    </Button>
  )
}

function FileGroup({
  label,
  paths,
  onOpen,
}: {
  readonly label: 'You added' | 'Made here'
  readonly paths: readonly string[]
  readonly onOpen: (path: string) => void
}) {
  const headingId = useId()
  if (paths.length === 0) return null
  return (
    <div role="group" aria-labelledby={headingId}>
      <div id={headingId} className="px-2.5 pt-1.5 pb-0.5 text-xs text-text-muted">
        {label}
      </div>
      {paths.map((path) => (
        <FileRow key={path} path={path} onOpen={() => onOpen(path)} />
      ))}
    </div>
  )
}

function ChatFolderFilesPanel({
  files,
  onOpenFile,
  onClose,
}: {
  readonly files: ChatFolderFiles
  readonly onOpenFile: (path: string) => void
  readonly onClose: () => void
}) {
  const showToast = useUIStore((state) => state.showToast)
  const more = moreFilesLabel(files)
  return (
    <>
      <div className="max-h-80 overflow-y-auto overscroll-contain">
        {files.fileCount === 0 && !files.fileCountCapped ? (
          <p className="px-2.5 py-2 text-sm text-text-tertiary">No files yet</p>
        ) : (
          <>
            <FileGroup label="You added" paths={files.addedByYou} onOpen={onOpenFile} />
            <FileGroup label="Made here" paths={files.madeHere} onOpen={onOpenFile} />
            {more ? <p className="px-2.5 py-1.5 text-xs text-text-muted">{more}</p> : null}
          </>
        )}
      </div>
      <div className="mt-1 flex gap-1.5 border-t border-border-light px-1 pt-2 pb-1">
        <Button
          size="xs"
          leftIcon={<FolderOpen aria-hidden="true" className="size-3.5" />}
          onClick={() => {
            onClose()
            void api
              .openPath(files.path)
              .catch(() => showToast('Could not open the chat folder.', 'error'))
          }}
        >
          Open folder
        </Button>
        <Button
          size="xs"
          leftIcon={<Copy aria-hidden="true" className="size-3.5" />}
          onClick={() => {
            onClose()
            api.copyToClipboard(files.path)
          }}
        >
          Copy path
        </Button>
      </div>
    </>
  )
}

/**
 * The header's Files button for a Session that works in or owns a Chat folder (ADR 0076): how many
 * files the folder holds, and a popover listing the ones the user attached apart from the ones made
 * there. A Session in a project that never was a Chat has none.
 */
export function ChatFolderFilesButton() {
  const { files, refetch } = useActiveChatFolderFiles()
  const openWorkspaceFile = useOpenWorkspaceFile()
  const [open, setOpen] = useState(false)
  if (files === null) return null
  const title = files.workingHere ? 'Files in this chat' : 'Files from the chat'
  return (
    <Popover
      escapeClipping
      open={open}
      onOpenChange={setOpen}
      placement="bottom-end"
      role="dialog"
      ariaLabel={title}
      className="w-72 p-1"
      trigger={({ toggle }) => (
        <Button
          variant="secondary"
          size="none"
          radius="sm"
          title={title}
          aria-label={files.fileCount > 0 ? `Files ${countLabel(files)}` : 'Files'}
          onClick={() => {
            if (!open) void refetch()
            toggle()
          }}
          className="no-drag h-7 gap-1.5 border-button-border px-2 text-xs"
        >
          <Paperclip aria-hidden="true" className="size-3.5 text-text-secondary" />
          <span className="@max-[720px]/header:hidden">Files</span>
          {files.fileCount > 0 ? (
            <span className="tabular-nums text-text-tertiary">{countLabel(files)}</span>
          ) : null}
        </Button>
      )}
    >
      <div className={MENU_SECTION_LABEL_CLASS}>{title}</div>
      <ChatFolderFilesPanel
        files={files}
        onClose={() => setOpen(false)}
        onOpenFile={(path) => {
          setOpen(false)
          // A Chat moved to a project shows the project in Files, so the file names its folder.
          if (files.workingHere) openWorkspaceFile(path)
          else openWorkspaceFile(path, null, files.path)
        }}
      />
    </Popover>
  )
}
