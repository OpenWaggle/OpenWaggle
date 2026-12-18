import type { MemoryNotesScope } from '@shared/types/memory-notes-page'
import type { MemoryProviderChoice } from '@shared/types/memory'
import { useState } from 'react'
import { useResourceProject } from '@/features/settings/hooks/useResourceProject'
import { usePreferencesStore } from '@/features/settings/state/preferences-store'
import { SettingsSectionContainer } from '../SettingsSectionContainer'
import { MemoryActivityLine } from './memory/MemoryActivityLine'
import { MemoryFolderCard } from './memory/MemoryFolderCard'
import { MemoryImportButton } from './memory/MemoryImportButton'
import { MemoryNotesList } from './memory/MemoryNotesList'
import { MemoryProviderPicker } from './memory/MemoryProviderPicker'
import { ProviderSwitchDialog } from './memory/ProviderSwitchDialog'
import { MemoryScopePicker } from './memory/MemoryScopePicker'
import { PersonalMemorySettings, ProjectMemorySwitch } from './memory/MemorySettingsCards'
import { useMemoryNotes } from './memory/use-memory-notes'
import { useProviderSwitch } from './memory/use-provider-switch'
import { VaultSetup } from './memory/VaultSetup'

const PERSONAL_NOTES: MemoryNotesScope = { kind: 'personal' }

/**
 * Where notes are kept (#622 decisions 5 and 24): the picker, the vault's setup while the vault is
 * shown, and the switch dialog. Choosing OpenWaggle switches at once (after the dialog); choosing
 * the vault shows its setup first, since it needs a folder before it can keep notes.
 */
function NotesPlace() {
  const providerSwitch = useProviderSwitch()
  const [shownChoice, setShown] = useState<MemoryProviderChoice | null>(null)
  const shown = shownChoice ?? providerSwitch.current
  const { state } = providerSwitch

  function choose(choice: MemoryProviderChoice) {
    setShown(choice)
    if (choice !== 'vault') providerSwitch.choose(choice)
  }

  function close() {
    // Cancel keeps the provider in use, so the picker shows it again.
    if (state.step === 'asking') setShown(null)
    providerSwitch.close()
  }

  return (
    <>
      <MemoryProviderPicker
        active={providerSwitch.current}
        shown={shown}
        pending={state.step !== 'idle'}
        onChoose={choose}
      />
      {providerSwitch.error ? (
        <p role="alert" className="text-xs text-error-text">
          {providerSwitch.error}
        </p>
      ) : null}
      {shown === 'vault' ? (
        <VaultSetup
          active={providerSwitch.current === 'vault'}
          onUse={() => providerSwitch.choose('vault')}
        />
      ) : null}
      {state.step === 'idle' || state.step === 'counting' ? null : (
        <ProviderSwitchDialog
          state={state}
          onCopy={providerSwitch.copy}
          onStartEmpty={providerSwitch.startEmpty}
          onClose={close}
        />
      )}
    </>
  )
}

/**
 * Settings > Memory (#622 decision 20): the rules for notes, where they are kept, and every Personal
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
  const provider = usePreferencesStore((state) => state.settings.memoryProvider)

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
          <NotesPlace />
          {provider === 'comb' ? (
            <MemoryFolderCard scope={scope} folder={page?.folder ?? null} />
          ) : null}
          <MemoryImportButton />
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
