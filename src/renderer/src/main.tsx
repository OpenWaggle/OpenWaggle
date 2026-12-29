import '@xterm/xterm/css/xterm.css'
import { StrictMode, Suspense } from 'react'
import { createRoot } from 'react-dom/client'
import { lazyTooltipHost } from '@/shared/lib/lazy-tooltip-host'
import { createRendererLogger } from '@/shared/lib/logger'
import { windowRole } from '@/shared/lib/window-role'
import { AppErrorBoundary } from '@/shared/ui/AppErrorBoundary'
import { enableInlineVisualizationOutcomeReporting } from '@/shared/lib/inline-visualization-reporting'
import { App } from './App'
import { startInitialRouteLoad } from './router'
import { restoreCachedAppearancePreferences } from './shared/lib/appearance-preferences-runtime'
import './styles/globals.css'
import { startWindowErrorReporting } from './window-error-reporting'

const TooltipHost = lazyTooltipHost(async () => {
  const module = await import('@/shared/ui/TooltipHost')
  return module.TooltipHost
})

function startApp() {
  // The startup skeleton paints in the last appearance before the Session Host answers.
  restoreCachedAppearancePreferences()
  // Fetch the launch route's chunks while the settings read is in flight (renderer-load B1).
  void startInitialRouteLoad()

  const root = document.getElementById('root')
  if (!root) throw new Error('Root element not found')

  createRoot(root).render(
    <StrictMode>
      <AppErrorBoundary>
        <App />
        <Suspense fallback={null}>
          <TooltipHost />
        </Suspense>
      </AppErrorBoundary>
    </StrictMode>,
  )

  // Off the first render, and off until this window's Settings have Usage statistics on.
  startWindowErrorReporting()
  // Measures the visualizations this window shows once one mounts; main records them under the same setting.
  enableInlineVisualizationOutcomeReporting()
}

const role = windowRole()
if (role.kind === 'unreadable') {
  // Never the whole app in a window opened as something else (`docs/specs/session-pop-out.md`).
  createRendererLogger('window-role').error('Unreadable window role', { argument: role.argument })
  window.close()
} else {
  startApp()
}
