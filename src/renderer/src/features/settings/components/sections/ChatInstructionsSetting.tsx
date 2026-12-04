import { useState } from 'react'
import { usePreferencesStore } from '@/features/settings/state'
import { createRendererLogger } from '@/shared/lib/logger'
import { Textarea } from '@/shared/ui/Textarea'

const logger = createRendererLogger('settings')

const CHAT_INSTRUCTIONS_ID = 'chat-instructions'
const CHAT_INSTRUCTIONS_HINT_ID = 'chat-instructions-hint'
const CHAT_INSTRUCTIONS_ROWS = 4

/**
 * **Chat instructions** (ADR 0075): text the agent of every Chat gets after OpenWaggle's
 * opening, and no Session in a project. Saved when the box loses focus.
 */
export function ChatInstructionsSetting() {
  const saved = usePreferencesStore((state) => state.settings.chatInstructions)
  const setChatInstructions = usePreferencesStore((state) => state.setChatInstructions)
  const [saving, setSaving] = useState(false)

  const save = (next: string) => {
    if (saving || next === saved) return
    setSaving(true)
    void setChatInstructions(next)
      .catch((error: unknown) => {
        logger.warn('Failed to save the Chat instructions', { error: String(error) })
      })
      .finally(() => setSaving(false))
  }

  return (
    <div className="space-y-3">
      <h3 className="text-base font-semibold text-text-primary">Chats</h3>
      <div className="space-y-2 rounded-lg border border-border bg-bg px-5 py-3">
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
          id={CHAT_INSTRUCTIONS_ID}
          aria-describedby={CHAT_INSTRUCTIONS_HINT_ID}
          defaultValue={saved}
          rows={CHAT_INSTRUCTIONS_ROWS}
          placeholder="For example: Answer in Portuguese. I'm not a developer."
          onBlur={(event) => save(event.currentTarget.value)}
        />
      </div>
    </div>
  )
}
