import type { DiffView } from '@shared/types/settings'
import { usePreferencesStore } from '@/features/settings/state'
import { Button } from '@/shared/ui/Button'
import { ToggleSwitch } from '@/shared/ui/ToggleSwitch'
import { useUIStore } from '@/shell/ui-store'
import { SettingsSectionContainer } from '../SettingsSectionContainer'
import { AppearanceChoiceSettings } from './AppearanceChoiceSettings'
import { ProjectIconsAppearanceSettings } from './ProjectIconsAppearanceSettings'
import { SidebarRowsAppearanceSettings } from './SidebarRowsAppearanceSettings'
import { SyntaxThemePicker } from './SyntaxThemePicker'
import { TerminalPaletteSettings } from './TerminalPaletteSettings'
import { TypographySettings } from './TypographySettings'

const DIFF_VIEW_LABELS: Record<DiffView, string> = {
  unified: 'Unified',
  split: 'Side by side',
}

function ReviewAppearanceSettings() {
  const diffView = usePreferencesStore((state) => state.settings.diffView)
  const diffWrapLines = usePreferencesStore((state) => state.settings.diffWrapLines)
  const setDiffView = usePreferencesStore((state) => state.setDiffView)
  const setDiffWrapLines = usePreferencesStore((state) => state.setDiffWrapLines)
  const showToast = useUIStore((state) => state.showToast)

  // Both controls fire their Settings write with `void`, so a transient Settings IPC failure
  // would otherwise float as an unhandled renderer rejection (Sentry issue OPENWAGGLE-6).
  // The store keeps the previous value, so the failure is shown and the next click retries it.
  const chooseDiffView = (view: DiffView) => {
    void setDiffView(view).catch((error: unknown) => {
      showToast(error instanceof Error ? error.message : 'Could not save the diff view.', 'error')
    })
  }
  const chooseWrapLines = (wrap: boolean) => {
    void setDiffWrapLines(wrap).catch((error: unknown) => {
      showToast(error instanceof Error ? error.message : 'Could not save line wrapping.', 'error')
    })
  }

  return (
    <section className="space-y-3" aria-labelledby="review-appearance-heading">
      <div>
        <h3 id="review-appearance-heading" className="text-base font-semibold text-text-primary">
          Review presentation
        </h3>
        <p className="mt-1 text-xs leading-5 text-text-tertiary">
          Keep code review readable without changing the underlying patch.
        </p>
      </div>
      <div className="overflow-hidden rounded-lg border border-border bg-bg-card">
        <div className="flex items-center justify-between gap-4 border-b border-border px-4 py-3">
          <span>
            <span className="block text-xs font-medium text-text-primary">Diff layout</span>
            <span className="mt-0.5 block text-xs text-text-muted">
              Choose a compact stream or compare both versions.
            </span>
          </span>
          <div className="flex rounded-md border border-border bg-bg-secondary p-0.5">
            {(['unified', 'split'] as const).map((view) => (
              <Button
                key={view}
                type="button"
                size="xs"
                variant={diffView === view ? 'subtle' : 'ghost'}
                aria-pressed={diffView === view}
                onClick={() => chooseDiffView(view)}
              >
                {DIFF_VIEW_LABELS[view]}
              </Button>
            ))}
          </div>
        </div>
        <div className="flex items-center justify-between gap-4 px-4 py-3">
          <span>
            <span className="block text-xs font-medium text-text-primary">Wrap long lines</span>
            <span className="mt-0.5 block text-xs text-text-muted">
              Keep review controls visible instead of scrolling horizontally.
            </span>
          </span>
          <ToggleSwitch
            checked={diffWrapLines}
            onCheckedChange={(checked) => chooseWrapLines(checked)}
            label="Wrap long lines"
            size="compact"
          />
        </div>
      </div>
    </section>
  )
}

function RightPanelAppearanceSettings() {
  const railVisible = usePreferencesStore((state) => state.settings.rightPanelRailVisibleWhenClosed)
  const setRailVisible = usePreferencesStore((state) => state.setRightPanelRailVisibleWhenClosed)
  const showToast = useUIStore((state) => state.showToast)
  const chooseRailVisible = (visible: boolean) => {
    void setRailVisible(visible).catch((error: unknown) => {
      showToast(
        error instanceof Error ? error.message : 'Could not save the right panel setting.',
        'error',
      )
    })
  }

  return (
    <section className="space-y-3" aria-labelledby="right-panel-appearance-heading">
      <div>
        <h3
          id="right-panel-appearance-heading"
          className="text-base font-semibold text-text-primary"
        >
          Right panel
        </h3>
        <p className="mt-1 text-xs leading-5 text-text-tertiary">
          Pin panels from All panels. To reorder the rail, press and hold an icon and drag it, or
          use ⌥↑ and ⌥↓.
        </p>
      </div>
      <div className="flex items-center justify-between gap-4 rounded-lg border border-border bg-bg-card px-4 py-3">
        <span>
          <span className="block text-xs font-medium text-text-primary">
            When the panel is closed
          </span>
          <span className="mt-0.5 block text-xs text-text-muted">
            Keep the panel rail on the right edge, or hide it together with the panel.
          </span>
        </span>
        <div className="flex rounded-md border border-border bg-bg-secondary p-0.5">
          {[
            { visible: true, label: 'Keep rail visible' },
            { visible: false, label: 'Hide rail' },
          ].map((option) => (
            <Button
              key={option.label}
              type="button"
              size="xs"
              variant={railVisible === option.visible ? 'subtle' : 'ghost'}
              aria-pressed={railVisible === option.visible}
              onClick={() => chooseRailVisible(option.visible)}
            >
              {option.label}
            </Button>
          ))}
        </div>
      </div>
    </section>
  )
}

function AccessibilityAppearanceSettings() {
  const motion = usePreferencesStore((state) => state.settings.appearancePreferences.motion)
  const setMotion = usePreferencesStore((state) => state.setAppearanceMotion)
  const showToast = useUIStore((state) => state.showToast)
  const reduced = motion === 'reduced'

  return (
    <section className="space-y-3" aria-labelledby="accessibility-appearance-heading">
      <div>
        <h3
          id="accessibility-appearance-heading"
          className="text-base font-semibold text-text-primary"
        >
          Accessibility
        </h3>
        <p className="mt-1 text-xs leading-5 text-text-tertiary">
          High-contrast syntax profiles stay independent, so accessibility choices do not replace a
          preferred everyday theme.
        </p>
      </div>
      <div className="flex items-center justify-between gap-4 rounded-lg border border-border bg-bg-card px-4 py-3">
        <span>
          <span className="block text-xs font-medium text-text-primary">Reduce motion</span>
          <span className="mt-0.5 block text-xs text-text-muted">
            Follow the operating system by default, or always minimize app animation.
          </span>
        </span>
        <ToggleSwitch
          checked={reduced}
          onCheckedChange={(checked) => {
            void setMotion(checked ? 'reduced' : 'system').catch((error: unknown) => {
              showToast(
                error instanceof Error ? error.message : 'Could not save motion preference.',
                'error',
              )
            })
          }}
          label="Reduce motion"
          size="compact"
        />
      </div>
    </section>
  )
}

export function AppearanceSection() {
  return (
    <SettingsSectionContainer className="space-y-9 pb-10">
      <header className="max-w-2xl">
        <h2 className="text-xl font-semibold tracking-tight text-text-primary">Appearance</h2>
        <p className="mt-1.5 text-sm leading-6 text-text-tertiary">
          Tune the workspace for reading, editing, reviewing, and terminal work. Theme packages
          provide the base; these preferences stay yours across projects and worktrees.
        </p>
      </header>
      <AppearanceChoiceSettings />
      <SyntaxThemePicker />
      <TerminalPaletteSettings />
      <TypographySettings />
      <SidebarRowsAppearanceSettings />
      <ProjectIconsAppearanceSettings />
      <RightPanelAppearanceSettings />
      <ReviewAppearanceSettings />
      <AccessibilityAppearanceSettings />
    </SettingsSectionContainer>
  )
}
