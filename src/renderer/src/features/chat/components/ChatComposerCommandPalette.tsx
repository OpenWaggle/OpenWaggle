import type { SkillDiscoveryItem } from '@shared/types/standards'
import type { WagglePreset } from '@shared/types/waggle'
import { CommandPalette } from '@/features/command-palette/components'

interface ChatComposerCommandPaletteProps {
  readonly open: boolean
  readonly slashSkills: readonly SkillDiscoveryItem[]
  readonly onSelectSkill: (skillId: string, skillName?: string) => void
  readonly onStartWaggle: (preset: WagglePreset) => void
  readonly onOpenSessionTree?: () => void
  readonly onForkToNewSession: () => void
  readonly onCloneToNewSession: () => void
}

/** Command palette overlay slot above the composer (extracted to keep ChatComposerStack small). */
export function ChatComposerCommandPalette(props: ChatComposerCommandPaletteProps) {
  if (!props.open) return null
  return (
    // In a small chat the transcript keeps 4.5rem, so the menu gives way instead and its list
    // scrolls. It gives way before the composer's frame, which may not shrink past its composer:
    // that frame shrinks only for its docked cards.
    <div className="mx-auto w-full max-w-180 px-5 pb-2 chat-small:flex chat-small:min-h-0 chat-small:shrink-1000 chat-small:flex-col">
      <CommandPalette
        slashSkills={props.slashSkills}
        onSelectSkill={props.onSelectSkill}
        onStartWaggle={props.onStartWaggle}
        {...(props.onOpenSessionTree === undefined
          ? {}
          : { onOpenSessionTree: props.onOpenSessionTree })}
        onForkToNewSession={props.onForkToNewSession}
        onCloneToNewSession={props.onCloneToNewSession}
      />
    </div>
  )
}
