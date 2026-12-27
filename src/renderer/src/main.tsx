import '@xterm/xterm/css/xterm.css'
import { lazy, StrictMode, Suspense } from 'react'
import { createRoot } from 'react-dom/client'
import { createRendererLogger } from '@/shared/lib/logger'
import { windowRole } from '@/shared/lib/window-role'
import { AppErrorBoundary } from '@/shared/ui/AppErrorBoundary'
import { App } from './App'
import { startInitialRouteLoad } from './router'
import { restoreCachedAppearancePreferences } from './shared/lib/appearance-preferences-runtime'
import './styles/globals.css'
import { startWindowErrorReporting } from './window-error-reporting'

/**
 * In its own chunk: the first paint needs no tooltip. When the chunk does not load, the window
 * works on with the browser's own tooltips instead of showing the error screen.
 */
const TooltipHost = lazy(async () => {
  try {
    const module = await import('@/shared/ui/TooltipHost')
    return { default: module.TooltipHost }
  } catch (error) {
    createRendererLogger('tooltip').error('Could not load the tooltip', { error: String(error) })
    return { default: () => null }
  }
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
}

const role = windowRole()
if (role.kind === 'unreadable') {
  // Never the whole app in a window opened as something else (`docs/specs/session-pop-out.md`).
  createRendererLogger('window-role').error('Unreadable window role', { argument: role.argument })
  window.close()
} else {
  startApp()
}
