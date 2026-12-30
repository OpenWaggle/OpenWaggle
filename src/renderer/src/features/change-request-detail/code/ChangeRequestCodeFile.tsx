import { match, matchBy } from '@openwaggle/ts-match'
import type {
  ChangeRequestDiffFile,
  ChangeRequestFileChange,
  ChangeRequestFilePatch,
} from '@shared/types/change-request-hosted'
import { ChevronDown, ChevronRight, ExternalLink } from 'lucide-react'
import { use } from 'react'
import {
  DiffCodeView,
  type DiffCodeViewRemoteReview,
  type DiffCodeViewReview,
  useDiffViewOptions,
} from '@/features/diff-panel/components'
import { Button } from '@/shared/ui/Button'
import { DiffCounts } from '@/shared/ui/DiffCounts'
import { patchWithholding, toGitFileDiff } from './change-request-code-files'
import { CodeNote, CodePatchSkeleton, CodeReadFailure } from './ChangeRequestCodeStates'
import type { CodeTabWords } from './code-tab-words'
import { ChangeRequestViewedBox } from './ChangeRequestViewedBox'
import { draftReview } from './ChangeRequestDraftComment'
import { patchLines } from './draft-lines'
import { CodeReviewContext } from './use-code-review'
import type { PatchRead } from './use-pinned-code-reads'

/** A file read without line comments: the host or the person cannot comment, or drafts are not kept. */
const NO_REVIEW: DiffCodeViewReview = {
  comments: [],
  activeCommentLocation: null,
  onSetActiveComment: () => undefined,
  onAddSingleComment: () => undefined,
  onAddToReview: () => undefined,
  onRemoveComment: () => undefined,
}

const CHANGE_LABEL: Readonly<Record<ChangeRequestFileChange, string | null>> = {
  added: 'Added',
  deleted: 'Deleted',
  renamed: 'Renamed',
  copied: 'Copied',
  modified: null,
}

interface FileActions {
  readonly words: CodeTabWords
  readonly onRetry: () => void
  readonly onLoadNewCommits: () => void
  readonly onOpenOnHost: () => void
}

function fileName(path: string) {
  return path.slice(path.lastIndexOf('/') + 1)
}

function OpenOnHostButton({ words, onOpenOnHost }: FileActions) {
  return (
    <Button variant="secondary" onClick={onOpenOnHost}>
      Open on {words.site}
    </Button>
  )
}

function FileDiff({
  file,
  patch,
  remoteReview,
}: {
  file: ChangeRequestDiffFile
  patch: ChangeRequestFilePatch
  remoteReview?: DiffCodeViewRemoteReview | null
}) {
  const { viewOptions } = useDiffViewOptions()
  const codeReview = use(CodeReviewContext)
  const comments = codeReview?.lineComments === true ? codeReview.drafts : null
  const baseReview =
    comments === null ? NO_REVIEW : draftReview(comments, file.path, patchLines(patch.patch))
  const review: DiffCodeViewReview =
    remoteReview === undefined || remoteReview === null
      ? baseReview
      : { ...baseReview, remote: remoteReview }
  return (
    <div className="flex min-h-0 min-w-0 flex-1">
      <DiffCodeView
        files={[toGitFileDiff(file, patch)]}
        isLoading={false}
        loadError={null}
        onRetryLoad={() => undefined}
        viewOptions={viewOptions}
        review={review}
        lineSelection={comments !== null}
        fileHeaders={false}
      />
    </div>
  )
}

function ReadPatch(
  props: FileActions & {
    file: ChangeRequestDiffFile
    patch: ChangeRequestFilePatch
    remoteReview?: DiffCodeViewRemoteReview | null
  },
) {
  const { file, patch, words, remoteReview } = props
  const open = <OpenOnHostButton {...props} />
  return match(patchWithholding(file, patch))
    .with('binary', () => (
      <CodeNote actions={open}>A binary file. {words.site} shows no lines for it.</CodeNote>
    ))
    .with('too-large', () => (
      <CodeNote actions={open}>
        The changes of this file are too large for {words.site} to send.
      </CodeNote>
    ))
    .with('pure-rename', () => (
      <CodeNote>Renamed from {file.previousPath ?? 'another path'} without changes.</CodeNote>
    ))
    .with('empty', () => <CodeNote>No lines of this file changed.</CodeNote>)
    .with('partial', () => (
      <>
        <p className="flex flex-wrap items-center gap-x-2 border-b border-border px-3 py-1.5 text-xs text-text-secondary">
          {words.site} sent part of the changes of this file.
          <Button variant="link" size="none" className="text-xs" onClick={props.onOpenOnHost}>
            See all on {words.site}
          </Button>
        </p>
        <FileDiff
          key={file.path}
          file={file}
          patch={patch}
          {...(remoteReview === undefined ? {} : { remoteReview })}
        />
      </>
    ))
    .with('none', () => (
      <FileDiff
        key={file.path}
        file={file}
        patch={patch}
        {...(remoteReview === undefined ? {} : { remoteReview })}
      />
    ))
    .exhaustive()
}

function PatchBody(
  props: FileActions & {
    file: ChangeRequestDiffFile
    patch: PatchRead
    remoteReview?: DiffCodeViewRemoteReview | null
  },
) {
  const { file, patch, words } = props
  return matchBy(patch, 'kind')
    .with('ready', (ready) => <ReadPatch {...props} patch={ready.patch} />)
    .with('loading', () => (
      <CodePatchSkeleton label={`Reading the changes of ${fileName(file.path)}`} />
    ))
    .with('failed', ({ failure }) =>
      failure.code === 'unsupported' ? (
        <CodeNote actions={<OpenOnHostButton {...props} />}>
          OpenWaggle cannot show the changes of a file on {words.site} yet.
        </CodeNote>
      ) : (
        <CodeReadFailure
          failure={failure}
          what={`the changes of ${fileName(file.path)}`}
          words={words}
          onRetry={props.onRetry}
          onOpenOnHost={props.onOpenOnHost}
        />
      ),
    )
    .with('needs-new-commits', () => (
      <CodeNote
        actions={
          <Button variant="secondary" onClick={props.onLoadNewCommits}>
            Load new commits
          </Button>
        }
      >
        This file was not read before the new commits arrived. Load them to read it.
      </CodeNote>
    ))
    .with('idle', () => null)
    .exhaustive()
}

export interface CodeFileDisplay {
  readonly headingId: string
  readonly collapsed?: boolean
  readonly onToggleCollapse?: () => void
  readonly remoteReview?: DiffCodeViewRemoteReview | null
}

/** One changed file: its collapsible header with counts, Viewed mark and host link, then its changes. */
export function ChangeRequestCodeFile(
  props: FileActions & {
    readonly file: ChangeRequestDiffFile
    readonly patch: PatchRead
    readonly display: CodeFileDisplay
  },
) {
  const { file, words, display } = props
  const collapsed = display.collapsed === true
  const onToggleCollapse = display.onToggleCollapse
  const change = CHANGE_LABEL[file.change]
  const title = file.previousPath === null ? file.path : `${file.previousPath} → ${file.path}`
  const CollapseIcon = collapsed ? ChevronRight : ChevronDown
  return (
    <section aria-label={file.path} className="flex min-h-0 min-w-0 flex-1 flex-col">
      <header className="flex h-9 shrink-0 items-center gap-2 border-b border-border pl-2 pr-1.5">
        {onToggleCollapse ? (
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label={collapsed ? `Expand ${file.path}` : `Collapse ${file.path}`}
            aria-expanded={!collapsed}
            title={collapsed ? 'Expand file' : 'Collapse file'}
            onClick={onToggleCollapse}
          >
            <CollapseIcon className="size-3.5" aria-hidden="true" />
          </Button>
        ) : null}
        <h3
          id={display.headingId}
          tabIndex={-1}
          title={title}
          className="min-w-0 flex-1 truncate font-mono text-xs text-text-primary outline-none"
        >
          {file.previousPath === null ? null : (
            <span className="text-text-tertiary">{file.previousPath} → </span>
          )}
          {file.path}
        </h3>
        {change === null ? null : (
          <span className="shrink-0 text-xs text-text-tertiary">{change}</span>
        )}
        <DiffCounts
          additions={file.additions}
          deletions={file.deletions}
          className="shrink-0 font-mono text-xs tabular-nums"
          additionsClassName="text-diff-add-mark"
          deletionsClassName="text-diff-remove-text"
        />
        <ChangeRequestViewedBox path={file.path} />
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label={`Open ${fileName(file.path)} on ${words.site}`}
          title={`Open ${fileName(file.path)} on ${words.site}`}
          onClick={props.onOpenOnHost}
        >
          <ExternalLink className="size-3.5" aria-hidden="true" />
        </Button>
      </header>
      {collapsed ? null : (
        <PatchBody
          {...props}
          {...(display.remoteReview === undefined ? {} : { remoteReview: display.remoteReview })}
        />
      )}
    </section>
  )
}
