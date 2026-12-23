import type { ReactNode, RefObject } from 'react'
import { cn } from '@/shared/lib/cn'
import { useComposerStore } from '../state/composer-store'
import type { VoiceRecorderMode } from '../hooks/useVoiceCapture'
import { ComposerAttachButton } from './ComposerAttachButton'
import { ComposerModelPicker } from './ComposerModelPicker'
import { type ComposerRunFinishing, ComposerSendControls } from './ComposerSendControls'
import { ComposerVoiceButton } from './ComposerVoiceButton'
import { ContextMeter } from './ContextMeter'
import { ThinkingLevelMenu } from './ThinkingLevelMenu'
import { ParallelSendHint } from './waggle/ParallelSendHint'

interface ComposerToolbarProps {
  readonly disabled?: boolean
  readonly accessControl?: ReactNode
  readonly submission: {
    readonly onSend: () => void
    readonly onCancel: () => void
    readonly isLoading: boolean
    readonly finishing?: ComposerRunFinishing
    readonly canSend: boolean
    readonly sendTitle?: string
    /** The primary action saves a queued-message edit instead of sending. */
    readonly savesEdit?: boolean
  }
  readonly onToggleVoice: () => void
  readonly voiceMode: VoiceRecorderMode
  readonly fileInputRef: RefObject<HTMLInputElement | null>
  /**
   * A queued-message edit's bar, in a short chat: it takes the place of the model, thinking and
   * context controls until the edit ends, so the toolbar stays one row.
   */
  readonly editStatus?: ReactNode
}

export function ComposerToolbar({
  disabled,
  accessControl,
  submission,
  onToggleVoice,
  voiceMode,
  fileInputRef,
  editStatus,
}: ComposerToolbarProps) {
  const editing = editStatus !== undefined && editStatus !== null
  // A Parallel Waggle sets thinking per model in its dock, and no single Session has a context.
  const parallel = useComposerStore((state) => state.parallelWaggle !== null)
  return (
    // The toolbar's width, as a container the toolbar itself can query: a container query never
    // matches the element that is the container.
    <div className="@container/composer-row">
      <div
        // It wraps for "Select model", which does not shrink (`globals.css`).
        data-composer-toolbar=""
        data-testid="composer-toolbar"
        // One row with a mouse, the model's name truncating first, down to 18rem. Below that the
        // controls do not fit even with the name cut short: at 800 x 600 and 125% with the sidebar
        // open the toolbar is 298px, and the thinking level lay over the model picker and the mic,
        // taking their clicks. There the send controls take a second row. A coarse pointer leaves
        // room between the controls for touch-sized hit areas, so in a small chat they wrap too. So
        // does a queued message's edit bar where it has no room.
        className={cn(
          '@container/composer-toolbar flex items-center gap-2 px-4 py-2 @max-xl/composer-toolbar:px-3 pointer-coarse:gap-3 chat-short:py-1',
          editing
            ? 'min-h-11 flex-wrap'
            : 'h-11 flex-nowrap @max-[18rem]/composer-row:h-auto @max-[18rem]/composer-row:flex-wrap chat-small:pointer-coarse:h-auto chat-small:pointer-coarse:flex-wrap',
        )}
      >
        <div className="flex shrink-0 items-center gap-1.5 pointer-coarse:gap-3">
          <ComposerAttachButton
            fileInputRef={fileInputRef}
            {...(disabled === undefined ? {} : { disabled })}
          />
          {accessControl}
        </div>
        {editStatus ?? (
          <div
            data-testid="composer-toolbar-actions"
            className="ml-auto flex min-w-0 items-center gap-2 @max-xl/composer-toolbar:gap-1.5 pointer-coarse:gap-3"
          >
            <ComposerModelPicker />
            {parallel ? null : <ThinkingLevelMenu />}
            {parallel ? null : <ContextMeter />}
          </div>
        )}
        <div
          className={cn(
            'flex shrink-0 flex-nowrap items-center gap-2 @max-xl/composer-toolbar:gap-1.5 pointer-coarse:gap-3 chat-small:pointer-coarse:ml-auto',
            editing
              ? 'ml-auto'
              : '@max-[18rem]/composer-row:basis-full @max-[18rem]/composer-row:justify-end',
          )}
          data-testid="composer-toolbar-primary-actions"
        >
          <ParallelSendHint />
          <ComposerVoiceButton
            mode={voiceMode}
            onToggleVoice={onToggleVoice}
            {...(disabled === undefined ? {} : { disabled })}
          />
          <ComposerSendControls
            isLoading={submission.isLoading}
            {...(submission.finishing === undefined ? {} : { finishing: submission.finishing })}
            canSend={submission.canSend}
            {...(submission.sendTitle === undefined ? {} : { sendTitle: submission.sendTitle })}
            {...(submission.savesEdit === undefined ? {} : { savesEdit: submission.savesEdit })}
            onSend={submission.onSend}
            onCancel={submission.onCancel}
          />
        </div>
      </div>
    </div>
  )
}
