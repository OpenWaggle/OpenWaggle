import { type RefObject, useEffect, useRef } from 'react'
import { usePreferencesStore } from '@/features/settings/state'
import { createRendererLogger } from '@/shared/lib/logger'
import { Textarea } from '@/shared/ui/Textarea'

const logger = createRendererLogger('settings')

const CHAT_INSTRUCTIONS_ID = 'chat-instructions'
const CHAT_INSTRUCTIONS_HINT_ID = 'chat-instructions-hint'
const CHAT_INSTRUCTIONS_ROWS = 4

/**
 * Saves `next` unless it is saved already or being saved (`sending`). Each change is saved, in
 * order: an edit made while the one before is saving is not dropped.
 */
function saveChatInstructions(next: string, sending: RefObject<string | null>) {
  const preferences = usePreferencesStore.getState()
  if (next === (sending.current ?? preferences.settings.chatInstructions)) return
  sending.current = next
  void preferences
    .setChatInstructions(next)
    .catch((error: unknown) => {
      logger.warn('Failed to save the Chat instructions', { error: String(error) })
    })
    .finally(() => {
      if (sending.current === next) sending.current = null
    })
}

/**
 * **Chat instructions** (ADR 0076): text the agent of every Chat gets after OpenWaggle's
 * opening, and no Session in a project. Saved when the box loses focus, and when the view closes
 * with the box still focused, which need not fire a blur (jsdom fires none).
 */
export function ChatInstructionsSetting() {
  const saved = usePreferencesStore((state) => state.settings.chatInstructions)
  const box = useRef<HTMLTextAreaElement>(null)
  const sending = useRef<string | null>(null)

  useEffect(() => {
    const element = box.current
    return () => {
      if (element) saveChatInstructions(element.value, sending)
    }
  }, [])

  return (
    <div className="space-y-3">
      <h3 className="text-base font-semibold text-text-primary">Chats</h3>
      <div className="space-y-2 rounded-lg border border-border bg-bg-card px-5 py-3">
        <div>
          <label
            htmlFor={CHAT_INSTRUCTIONS_ID}
            className="block text-xs font-medium text-text-primary"
          >
            Chat instructions
          </label>
          <p id={CHAT_INSTRUCTIONS_HINT_ID} className="mt-0.5 text-xs text-text-tertiary">
            The agent reads these in every chat, after OpenWaggle&apos;s own instructions. Sessions
            in a project don&apos;t get them.
          </p>
        </div>
        <Textarea
          ref={box}
          id={CHAT_INSTRUCTIONS_ID}
          aria-describedby={CHAT_INSTRUCTIONS_HINT_ID}
          defaultValue={saved}
          rows={CHAT_INSTRUCTIONS_ROWS}
          placeholder="For example: Answer in Portuguese. I'm not a developer."
          onBlur={(event) => saveChatInstructions(event.currentTarget.value, sending)}
        />
      </div>
    </div>
  )
}
