import type { MemoryNotesScope } from '@shared/types/memory-notes-page'
import { useState } from 'react'
import { useResourceProject } from '@/features/settings/hooks/useResourceProject'
import { SettingsSectionContainer } from '../SettingsSectionContainer'
import { MemoryActivityLine } from './memory/MemoryActivityLine'
import { MemoryFolderCard } from './memory/MemoryFolderCard'
import { MemoryNotesList } from './memory/MemoryNotesList'
import { MemoryScopePicker } from './memory/MemoryScopePicker'
import { PersonalMemorySettings, ProjectMemorySwitch } from './memory/MemorySettingsCards'
import { useMemoryNotes } from './memory/use-memory-notes'

const PERSONAL_NOTES: MemoryNotesScope = { kind: 'personal' }

/**
 * Settings > Memory (#622 decision 20): the rules for notes, Comb's folder, and every Personal
 * note grouped as Sessions load them, with the local counts of the last 30 days. A project shows
 * only its "Use my Personal notes here" switch until Project notes ship (stage 7).
 *
 * The page never names the Environment: the desktop app is connected to one Session Host, on this
 * computer (ADR 0079 stage 1). When a client can reach more than one Environment (ADR 0080), the
 * heading names the one whose notes it shows, as "Personal notes on home-server".
 */
export function MemorySection() {
  const { projects, displayNames } = useResourceProject()
  const [scope, setScope] = useState<MemoryNotesScope>(PERSONAL_NOTES)
  // Only Personal notes are listed: Project notes ship in stage 7 of #622.
  const notes = useMemoryNotes(PERSONAL_NOTES)
  const page = notes.data

  return (
    <SettingsSectionContainer className="space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex flex-col gap-1">
          <h2 className="text-base font-semibold text-text-primary">Memory</h2>
          <p className="text-xs text-text-tertiary">
            Notes the agent keeps from one Session to the next.
          </p>
        </div>
        <MemoryScopePicker
          scope={scope}
          projects={projects}
          displayNames={displayNames}
          onChange={setScope}
        />
      </div>
      {scope.kind === 'personal' ? (
        <>
          <PersonalMemorySettings />
          <MemoryFolderCard scope={scope} folder={page?.folder ?? null} />
          <MemoryNotesList scope={scope} query={notes} />
        </>
      ) : (
        <>
          <ProjectMemorySwitch projectPath={scope.projectPath} />
          <p className="text-xs text-text-tertiary">
            Notes about the project itself come in a later version.
          </p>
        </>
      )}
      <MemoryActivityLine />
    </SettingsSectionContainer>
  )
}
