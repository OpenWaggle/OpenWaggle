import type { MemoryNotesScope } from '@shared/types/memory-notes-page'
import { useState } from 'react'
import { useResourceProject } from '@/features/settings/hooks/useResourceProject'
import { SettingsSectionContainer } from '../SettingsSectionContainer'
import { MemoryActivityLine } from './memory/MemoryActivityLine'
import { MemoryFolderCard } from './memory/MemoryFolderCard'
import { MemoryNotesList } from './memory/MemoryNotesList'
import { MemoryScopePicker } from './memory/MemoryScopePicker'
import { PersonalMemorySettings, ProjectMemorySwitches } from './memory/MemorySettingsCards'
import { useMemoryNotes } from './memory/use-memory-notes'

/**
 * Settings > Memory (#622 decision 20): the rules for notes, Comb's folder, and every note of the
 * chosen set grouped as Sessions load them, with the local counts of the last 30 days.
 *
 * The page never names the Environment: the desktop app is connected to one Session Host, on this
 * computer (ADR 0079 stage 1). When a client can reach more than one Environment (ADR 0080), the
 * heading names the one whose notes it shows, as "Personal notes on home-server".
 */
export function MemorySection() {
  const { projects, displayNames } = useResourceProject()
  const [scope, setScope] = useState<MemoryNotesScope>({ kind: 'personal' })
  const notes = useMemoryNotes(scope)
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
        <PersonalMemorySettings />
      ) : (
        <ProjectMemorySwitches projectPath={scope.projectPath} />
      )}
      <MemoryFolderCard scope={scope} folder={page?.folder ?? null} />
      <MemoryNotesList key={JSON.stringify(scope)} scope={scope} query={notes} />
      <MemoryActivityLine />
    </SettingsSectionContainer>
  )
}
