import { useState } from 'react'
import { usePreferencesStore } from '@/features/settings/state'
import { rendererQueryClient } from '@/queries/query-client'
import { queryKeys } from '@/queries/query-keys'
import { createRendererLogger } from '@/shared/lib/logger'
import { ToggleSwitch } from '@/shared/ui/ToggleSwitch'

const logger = createRendererLogger('settings')

const LABEL = 'Use git host avatars as project icons'

/**
 * Settings › Appearance › Project icons. A project's own icon is always shown; this only lets a
 * project that has none show its GitHub owner's avatar, which asks github.com for it.
 */
export function ProjectIconsAppearanceSettings() {
  const enabled = usePreferencesStore((state) => state.settings.useGitHostProjectAvatars)
  const setEnabled = usePreferencesStore((state) => state.setUseGitHostProjectAvatars)
  const [saving, setSaving] = useState(false)
  const descriptionId = 'project-icons-git-host-avatars-description'

  const change = (next: boolean) => {
    if (saving) return
    setSaving(true)
    void setEnabled(next)
      .then(() => rendererQueryClient.invalidateQueries({ queryKey: queryKeys.projectIcons }))
      .catch((error: unknown) => {
        logger.warn('Failed to update the project avatar setting', { error: String(error) })
      })
      .finally(() => setSaving(false))
  }

  return (
    <section className="space-y-3" aria-labelledby="project-icons-appearance-heading">
      <div>
        <h3
          id="project-icons-appearance-heading"
          className="text-base font-semibold text-text-primary"
        >
          Project icons
        </h3>
        <p className="mt-1 text-xs leading-5 text-text-tertiary">
          Projects show an icon found in their folder. Without one they show their initials.
        </p>
      </div>
      <div className="flex items-center justify-between gap-4 rounded-lg border border-border bg-bg-card px-4 py-3">
        <span className="min-w-0">
          <span className="block text-xs font-medium text-text-primary">{LABEL}</span>
          <span className="mt-0.5 block text-xs text-text-muted" id={descriptionId}>
            For a project on GitHub with no icon of its own, show the owner's public avatar. This
            downloads it from github.com with no sign-in and keeps it for 7 days. Off, nothing is
            requested.
          </span>
        </span>
        <ToggleSwitch
          label={LABEL}
          checked={enabled}
          describedBy={descriptionId}
          disabled={saving}
          focusableWhenDisabled
          onCheckedChange={change}
          size="compact"
        />
      </div>
    </section>
  )
}
