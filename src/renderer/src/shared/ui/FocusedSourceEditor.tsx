import { Editor, type EditorChange, type EditorOptions, type EditorType } from '@pierre/diffs/edit'
import {
  EditProvider,
  File,
  useWorkerPool,
  Virtualizer,
  WorkerPoolContextProvider,
} from '@pierre/diffs/react'
import type { WorkspaceDocumentChange } from '@shared/types/workspace-files'
import { type KeyboardEvent, useEffect, useRef, useState } from 'react'
import { useSyntaxTheme } from '@/shared/hooks/useSyntaxTheme'
import { cn } from '@/shared/lib/cn'
import { api } from '@/shared/lib/ipc'
import { pierreLanguageId } from '@/shared/lib/syntax/pierre-syntax-runtime'
import { PIERRE_WORKER_POOL_OPTIONS } from '@/shared/lib/syntax/pierre-worker-pool'

const EDITOR_OVERSCROLL_PX = 600
const EDITOR_OBSERVER_MARGIN_PX = 1_200
const EDITOR_OPTIONS: EditorOptions<'file', undefined, undefined> = {}

function toWorkspaceChange(change: EditorChange) {
  return {
    rangeOffset: change.start,
    rangeLength: change.end - change.start,
    text: change.text,
  }
}

function FocusedEditorWorkerTheme({ theme }: { readonly theme: string }) {
  const workerPool = useWorkerPool()
  useEffect(() => {
    void workerPool?.setRenderOptions({ theme })
  }, [theme, workerPool])
  return null
}

export function FocusedSourceEditor({
  source,
  path,
  language,
  cacheKey,
  targetLine,
  wordWrap,
  className,
  ariaLabel,
  onChange,
  onSave,
}: {
  readonly source: string
  readonly path: string
  readonly language: string
  readonly cacheKey: string
  readonly targetLine?: number | null
  readonly wordWrap: boolean
  readonly className?: string
  readonly ariaLabel: string
  readonly onChange: (changes: readonly WorkspaceDocumentChange[], readSource: () => string) => void
  readonly onSave: () => void
}) {
  const { shikiTheme, variant } = useSyntaxTheme()
  const editorLanguage = pierreLanguageId(language)
  const changeHandler = useRef(onChange)
  const targetLineRef = useRef(targetLine)
  useEffect(() => {
    changeHandler.current = onChange
  }, [onChange])
  useEffect(() => {
    targetLineRef.current = targetLine
  }, [targetLine])
  const [createEditor] = useState(
    () =>
      <EType extends EditorType>(
        editorType: EType,
        options: EditorOptions<EType, undefined, undefined>,
      ) =>
        new Editor(editorType, {
          ...options,
          // The renderer's permission policy denies the browser clipboard, so paste reads the
          // system clipboard through the desktop bridge. It holds plain text only; an empty answer
          // for Pierre's multi-selection type makes the editor paste that text into each caret.
          clipboard: {
            readText: (type?: string) =>
              type === undefined ? api.readFromClipboard() : Promise.resolve(''),
          },
          onAttach: (editor, fileInstance) => {
            options.onAttach?.(editor, fileInstance)
            const lineNumber = targetLineRef.current
            if (lineNumber) editor.focus({ lineNumber })
            else editor.focus({ lineNumber: 'first-visible' })
          },
          onChange: (event) => {
            changeHandler.current(event.changes.map(toWorkspaceChange), () => event.file.contents)
          },
        }),
  )
  function handleKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (!(event.metaKey || event.ctrlKey) || event.key.toLowerCase() !== 's') return
    event.preventDefault()
    onSave()
  }

  return (
    <section
      aria-label={ariaLabel}
      className={cn('diff-chrome min-h-0 overflow-hidden bg-bg', className)}
      data-syntax-theme={shikiTheme}
      onKeyDownCapture={handleKeyDown}
    >
      <WorkerPoolContextProvider
        poolOptions={PIERRE_WORKER_POOL_OPTIONS}
        highlighterOptions={{ langs: [editorLanguage], theme: shikiTheme }}
      >
        <FocusedEditorWorkerTheme theme={shikiTheme} />
        <EditProvider createEditor={createEditor}>
          <Virtualizer
            className="h-full overflow-auto"
            contentClassName="min-h-full"
            config={{
              overscrollSize: EDITOR_OVERSCROLL_PX,
              intersectionObserverMargin: EDITOR_OBSERVER_MARGIN_PX,
            }}
          >
            <File
              file={{ name: path, contents: source, lang: editorLanguage, cacheKey }}
              edit
              editorOptions={EDITOR_OPTIONS}
              options={{
                disableFileHeader: true,
                overflow: wordWrap ? 'wrap' : 'scroll',
                theme: shikiTheme,
                themeType: variant.includes('light') ? 'light' : 'dark',
              }}
            />
          </Virtualizer>
        </EditProvider>
      </WorkerPoolContextProvider>
    </section>
  )
}
