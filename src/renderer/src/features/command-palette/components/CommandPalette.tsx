import type { SkillDiscoveryItem } from '@shared/types/standards'
import type { WagglePreset } from '@shared/types/waggle'
import { useEffect, useRef } from 'react'
import { useComposerStore } from '@/features/composer/state'
import { usePressElsewhereCloses } from '@/shared/hooks/usePressElsewhereCloses'
import { useUIStore } from '@/shell/ui-store'
import { useCommandPaletteItems } from '../hooks/useCommandPaletteItems'
import { useCommandPaletteKeyboard } from '../hooks/useCommandPaletteKeyboard'
import { CommandPaletteList } from './CommandPaletteList'

interface CommandPaletteProps {
  readonly slashSkills: readonly SkillDiscoveryItem[]
  readonly onSelectSkill: (skillId: string, skillName?: string) => void
  readonly onStartWaggle: (preset: WagglePreset) => void
  readonly onOpenSessionTree?: () => void
  readonly onForkToNewSession?: () => void
  readonly onCloneToNewSession?: () => void
}

export function CommandPalette({
  slashSkills,
  onSelectSkill,
  onStartWaggle,
  onOpenSessionTree,
  onForkToNewSession,
  onCloneToNewSession,
}: CommandPaletteProps) {
  const closeSlashCommandMenu = useUIStore((s) => s.closeSlashCommandMenu)
  const editor = useComposerStore((s) => s.lexicalEditor)
  const activeSlashCommand = useComposerStore((s) => s.activeSlashCommand)
  const highlightIndex = useComposerStore((s) => s.slashHighlightIndex)
  const setHighlightIndex = useComposerStore((s) => s.setSlashHighlightIndex)
  const setDismissedSlashToken = useComposerStore((s) => s.setDismissedSlashToken)
  const filter = useComposerStore((s) => s.slashMenuFilter)
  const containerRef = useRef<HTMLDivElement>(null)
  const listRef = useRef<HTMLDivElement>(null)
  const query = activeSlashCommand?.query ?? ''
  const items = useCommandPaletteItems({
    query,
    filter,
    slashSkills,
    onSelectSkill,
    onStartWaggle,
    ...(onOpenSessionTree === undefined ? {} : { onOpenSessionTree }),
    ...(onForkToNewSession === undefined ? {} : { onForkToNewSession }),
    ...(onCloneToNewSession === undefined ? {} : { onCloneToNewSession }),
  })
  function dismiss() {
    setDismissedSlashToken(activeSlashCommand?.token ?? null)
    closeSlashCommandMenu()
  }
  useCommandPaletteKeyboard({
    editor,
    items,
    highlightIndex,
    setHighlightIndex,
    listRef,
    onClose: dismiss,
  })
  usePressElsewhereCloses(containerRef, dismiss)

  useEffect(() => {
    if (highlightIndex >= items.length) setHighlightIndex(0)
  }, [highlightIndex, items.length, setHighlightIndex])

  return (
    <div
      ref={containerRef}
      role="menu"
      aria-label="Slash command menu"
      className="w-full overflow-hidden rounded-xl border border-input-card-border bg-bg shadow-xl chat-small:flex chat-small:min-h-0 chat-small:flex-col"
    >
      <CommandPaletteList
        items={items}
        highlightIndex={highlightIndex}
        onHighlightIndexChange={setHighlightIndex}
        listRef={listRef}
      />
    </div>
  )
}
