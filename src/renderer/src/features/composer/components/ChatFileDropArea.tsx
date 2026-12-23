import type { DragEvent, HTMLAttributes, ReactNode, Ref } from 'react'
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react'
import { isExternalFileDrag } from '../lib/queued-message-drag'
import { ComposerDropOverlay } from './ComposerDropOverlay'

export interface ChatFileDropHandler {
  readonly disabled: boolean
  readonly isAtCapacity: boolean
  readonly handleDropFiles: (files: readonly File[]) => Promise<void>
}

interface ChatFileDropContextValue {
  readonly register: (handler: ChatFileDropHandler | null) => void
}

const ChatFileDropContext = createContext<ChatFileDropContextValue | null>(null)

export function useChatFileDropTarget() {
  return useContext(ChatFileDropContext)
}

interface ChatFileDropAreaProps extends Omit<
  HTMLAttributes<HTMLDivElement>,
  'children' | 'onDragEnter' | 'onDragLeave' | 'onDragOver' | 'onDrop'
> {
  readonly children: ReactNode
  readonly ref?: Ref<HTMLDivElement>
}

/**
 * Whole-chat file drop target covering both transcript and composer. Only external file drags
 * show the overlay; internal drags (such as queued-message reordering) are ignored.
 */
export function ChatFileDropArea({
  children,
  className = 'relative flex min-h-0 flex-1 flex-col overflow-hidden',
  ref,
  ...rest
}: ChatFileDropAreaProps) {
  const handlerRef = useRef<ChatFileDropHandler | null>(null)
  const dragCounterRef = useRef(0)
  const [dragState, setDragState] = useState<{
    readonly active: boolean
    readonly isAtCapacity: boolean
  }>({ active: false, isAtCapacity: false })

  const register = useCallback((handler: ChatFileDropHandler | null) => {
    handlerRef.current = handler
    if (!handler || handler.disabled) {
      dragCounterRef.current = 0
      setDragState((previous) =>
        previous.active ? { active: false, isAtCapacity: false } : previous,
      )
    }
  }, [])

  const contextValue = useMemo(() => ({ register }), [register])

  useEffect(() => {
    function resetDrag() {
      if (dragCounterRef.current === 0) return
      dragCounterRef.current = 0
      setDragState({ active: false, isAtCapacity: false })
    }
    window.addEventListener('dragend', resetDrag)
    window.addEventListener('blur', resetDrag)
    return () => {
      window.removeEventListener('dragend', resetDrag)
      window.removeEventListener('blur', resetDrag)
    }
  }, [])

  function handleDragEnter(event: DragEvent<HTMLDivElement>) {
    const handler = handlerRef.current
    if (!handler || handler.disabled || !isExternalFileDrag(event.dataTransfer)) return
    event.preventDefault()
    dragCounterRef.current += 1
    setDragState({ active: true, isAtCapacity: handler.isAtCapacity })
  }

  function handleDragOver(event: DragEvent<HTMLDivElement>) {
    const handler = handlerRef.current
    if (!handler || !isExternalFileDrag(event.dataTransfer)) return
    event.preventDefault()
    if (handler.disabled || handler.isAtCapacity) {
      event.dataTransfer.dropEffect = 'none'
    }
  }

  function handleDragLeave(event: DragEvent<HTMLDivElement>) {
    if (dragCounterRef.current === 0 && !isExternalFileDrag(event.dataTransfer)) return
    event.preventDefault()
    dragCounterRef.current = Math.max(0, dragCounterRef.current - 1)
    if (dragCounterRef.current === 0) {
      setDragState({ active: false, isAtCapacity: false })
    }
  }

  function handleDrop(event: DragEvent<HTMLDivElement>) {
    const handler = handlerRef.current
    if (!isExternalFileDrag(event.dataTransfer)) return
    event.preventDefault()
    dragCounterRef.current = 0
    setDragState({ active: false, isAtCapacity: false })
    if (!handler || handler.disabled) return
    void handler.handleDropFiles(Array.from(event.dataTransfer.files))
  }

  return (
    <ChatFileDropContext value={contextValue}>
      <div
        aria-label="Chat file drop zone"
        {...rest}
        ref={ref}
        className={className}
        onDragEnter={handleDragEnter}
        onDragLeave={handleDragLeave}
        onDragOver={handleDragOver}
        onDrop={handleDrop}
      >
        {dragState.active ? (
          <ComposerDropOverlay isAtCapacity={dragState.isAtCapacity} variant="chat" />
        ) : null}
        {children}
      </div>
    </ChatFileDropContext>
  )
}
