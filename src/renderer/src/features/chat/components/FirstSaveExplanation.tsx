import { Button } from '@/shared/ui/Button'

interface FirstSaveExplanationProps {
  readonly onGotIt: () => void
  readonly onSeeNotes: () => void
  readonly onTurnOff: () => void
}

/**
 * The one-time explanation of Memory, inside the first saved row (#622 decision 20): what the
 * agent keeps, where notes live, and that they reach the model like the rest of the chat.
 */
export function FirstSaveExplanation({
  onGotIt,
  onSeeNotes,
  onTurnOff,
}: FirstSaveExplanationProps) {
  return (
    <section
      aria-label="About Memory"
      className="mt-1 ml-5.5 flex flex-col gap-2 rounded-lg border border-border bg-bg-secondary/50 px-3 py-2.5 text-sm"
      data-qa="memory-first-save-explanation"
    >
      <p className="font-medium text-text-primary">The agent can now keep notes</p>
      <ul className="list-disc space-y-0.5 pl-4 text-text-secondary">
        <li>
          It saves lasting things you tell it, like this one, and uses them in your next Chats.
        </li>
        <li>Notes stay on this computer, in a folder you can open.</li>
        <li>They are sent to the model you use, like the rest of the chat.</li>
      </ul>
      <div className="flex flex-wrap items-center gap-2 pt-0.5">
        <Button variant="accent" size="xs" onClick={onGotIt}>
          Got it
        </Button>
        <Button variant="secondary" size="xs" onClick={onSeeNotes}>
          See my notes
        </Button>
        <Button variant="ghost" size="xs" onClick={onTurnOff}>
          Turn off Memory
        </Button>
      </div>
    </section>
  )
}
