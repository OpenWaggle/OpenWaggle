import { ALWAYS_LOADED_LIMITS } from '@shared/constants/memory'
import { projectMemorySettings } from '@shared/domain/project-memory-settings'
import { useState } from 'react'
import { usePreferencesStore } from '@/features/settings/state/preferences-store'
import { createRendererLogger } from '@/shared/lib/logger'
import { Select } from '@/shared/ui/Select'
import { ToggleSwitch } from '@/shared/ui/ToggleSwitch'
import { Row } from '../notifications/NotificationSettingRow'
import { useRefreshMemoryNotes } from './use-memory-notes'

const logger = createRendererLogger('settings/memory')

/**
 * Saves one Memory setting. The store keeps the previous value when the write fails, so the
 * failure is shown and logged, and trying again works.
 */
function useSettingWrite() {
  const [error, setError] = useState<string | null>(null)
  const write = (save: () => Promise<void>, after?: () => unknown) => {
    setError(null)
    void save()
      .then(after)
      .catch((cause: unknown) => {
        logger.warn('A Memory setting could not be saved', { error: String(cause) })
        setError('The setting could not be saved. Try again.')
      })
  }
  return { error, write }
}

function SettingError({ error }: { readonly error: string | null }) {
  if (!error) return null
  return (
    <p role="alert" className="border-t border-border px-5 py-2 text-xs text-error-text">
      {error}
    </p>
  )
}

function isAlwaysLoadedLimit(value: number) {
  return ALWAYS_LOADED_LIMITS.find((limit) => limit === value) ?? null
}

/** The rules for Personal notes, everywhere they are read. */
export function PersonalMemorySettings() {
  const inChats = usePreferencesStore((state) => state.settings.memoryInChats)
  const inProjects = usePreferencesStore((state) => state.settings.memoryPersonalNotesInProjects)
  const limit = usePreferencesStore((state) => state.settings.memoryAlwaysLoadedLimit)
  const setInChats = usePreferencesStore((state) => state.setMemoryInChats)
  const setInProjects = usePreferencesStore((state) => state.setMemoryPersonalNotesInProjects)
  const setLimit = usePreferencesStore((state) => state.setMemoryAlwaysLoadedLimit)
  const askBeforeSaving = usePreferencesStore((state) => state.settings.memoryAskBeforeSaving)
  const setAskBeforeSaving = usePreferencesStore((state) => state.setMemoryAskBeforeSaving)
  const refreshNotes = useRefreshMemoryNotes()
  const { error, write } = useSettingWrite()

  return (
    <section aria-label="Memory settings" className="rounded-lg border border-border bg-bg">
      <Row
        label="Notes in Chats"
        description="The agent reads your Personal notes in Chats and saves new ones there."
      >
        <ToggleSwitch
          label="Notes in Chats"
          checked={inChats}
          onCheckedChange={(next) => write(() => setInChats(next))}
        />
      </Row>
      <Row
        label="Use my Personal notes in projects"
        description="Sessions in projects read them. They never save to them."
      >
        <ToggleSwitch
          label="Use my Personal notes in projects"
          checked={inProjects}
          onCheckedChange={(next) => write(() => setInProjects(next))}
        />
      </Row>
      <Row
        label="Ask me before saving"
        description="Every save waits for your OK. A save after the agent read a web page always does."
      >
        <ToggleSwitch
          label="Ask me before saving"
          checked={askBeforeSaving}
          onCheckedChange={(next) => write(() => setAskBeforeSaving(next))}
        />
      </Row>
      <Row
        label="Always-loaded limit"
        description="Pinned notes load at the start of every Session, up to this many tokens. Past it, the agent has to shorten, merge or unpin a note."
      >
        <Select
          aria-label="Always-loaded limit"
          selectSize="xs"
          value={String(limit)}
          onChange={(event) => {
            const next = isAlwaysLoadedLimit(Number(event.target.value))
            if (next !== null) write(() => setLimit(next), refreshNotes)
          }}
        >
          {ALWAYS_LOADED_LIMITS.map((option) => (
            <option key={option} value={String(option)}>
              {option.toLocaleString()} tokens
            </option>
          ))}
        </Select>
      </Row>
      <SettingError error={error} />
    </section>
  )
}

/** One project's two switches (#622 decision 10). */
export function ProjectMemorySwitches({ projectPath }: { readonly projectPath: string }) {
  const byProject = usePreferencesStore((state) => state.settings.memoryByProject)
  const inProjects = usePreferencesStore((state) => state.settings.memoryPersonalNotesInProjects)
  const setProjectMemory = usePreferencesStore((state) => state.setProjectMemory)
  const switches = projectMemorySettings(byProject, projectPath)
  const { error, write } = useSettingWrite()

  return (
    <section aria-label="Project memory settings" className="rounded-lg border border-border bg-bg">
      <Row
        label="Use my Personal notes here"
        description={
          inProjects
            ? 'Sessions in this project read your Personal notes.'
            : 'Off in every project until you turn on “Use my Personal notes in projects” under Personal notes.'
        }
      >
        <ToggleSwitch
          label="Use my Personal notes here"
          // Sessions read Personal notes only when both switches are on, so the project
          // switch shows that effective state and waits for the app-wide one.
          checked={inProjects && switches.usePersonalNotes}
          disabled={!inProjects}
          onCheckedChange={(next) =>
            write(() => setProjectMemory(projectPath, { usePersonalNotes: next }))
          }
        />
      </Row>
      <Row
        label="Keep notes for this project"
        description="Sessions here save notes about this project. They stay on this computer and are never committed."
      >
        <ToggleSwitch
          label="Keep notes for this project"
          checked={switches.keepProjectNotes}
          onCheckedChange={(next) =>
            write(() => setProjectMemory(projectPath, { keepProjectNotes: next }))
          }
        />
      </Row>
      <SettingError error={error} />
    </section>
  )
}
