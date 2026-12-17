import { useId, useState } from 'react'
import { Button } from '@/shared/ui/Button'
import { ModalDialog } from '@/shared/ui/ModalDialog'
import { ToggleSwitch } from '@/shared/ui/ToggleSwitch'
import { answerMemorySetup, type MemorySetupChoice } from '../lib/memory-setup'

interface SwitchRowProps {
  readonly title: string
  readonly description: string
  readonly checked: boolean
  readonly onCheckedChange: (checked: boolean) => void
}

function SwitchRow({ title, description, checked, onCheckedChange }: SwitchRowProps) {
  return (
    <div className="flex items-center gap-3 rounded-lg border border-border-light px-3 py-2.5">
      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="text-sm text-text-primary">{title}</span>
        <span className="text-xs text-text-tertiary">{description}</span>
      </div>
      <ToggleSwitch label={title} checked={checked} onCheckedChange={onCheckedChange} />
    </div>
  )
}

/**
 * Offers Memory once to a person who had Sessions before it shipped (#622 decision 17): notes
 * stay off until they choose. Both switches start on; Turn on saves them, and Not now or closing
 * the dialog leaves notes off. Either answer is final: Settings > Memory changes it later.
 */
export function MemorySetupDialog() {
  const headingId = useId()
  const [choice, setChoice] = useState<MemorySetupChoice>({
    notesInChats: true,
    personalNotesInProjects: true,
  })

  return (
    <ModalDialog
      labelledBy={headingId}
      onClose={() => void answerMemorySetup(null)}
      className="max-w-110"
    >
      <div className="flex flex-col gap-3 p-5">
        <h2 id={headingId} className="text-base font-semibold text-text-primary">
          The agent can now keep notes
        </h2>
        <p className="text-sm text-text-secondary">
          It can remember things like “answers in Spanish” from one Session to the next. Memory
          stays off until you choose.
        </p>
        <SwitchRow
          title="Notes in Chats"
          description="The agent saves lasting things you tell it and uses them in your next Chats."
          checked={choice.notesInChats}
          onCheckedChange={(notesInChats) => setChoice((current) => ({ ...current, notesInChats }))}
        />
        <SwitchRow
          title="Use my Personal notes in projects"
          description="Sessions in projects read them. They never save to them."
          checked={choice.personalNotesInProjects}
          onCheckedChange={(personalNotesInProjects) =>
            setChoice((current) => ({ ...current, personalNotesInProjects }))
          }
        />
        <p className="text-xs text-text-tertiary">
          Notes stay on this computer and are sent to the model you use, like the rest of the
          conversation. You can see, edit and delete them in Settings &gt; Memory.
        </p>
        <div className="mt-1 flex justify-end gap-2">
          <Button variant="ghost" size="sm" onClick={() => void answerMemorySetup(null)}>
            Not now
          </Button>
          <Button variant="accent" size="sm" onClick={() => void answerMemorySetup(choice)}>
            Turn on
          </Button>
        </div>
      </div>
    </ModalDialog>
  )
}
