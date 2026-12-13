/**
 * Applies the cached interface scale before the first paint, so the startup frame in index.html
 * has the shell's geometry, and marks a Session pop-out's page (`?window=pop-out`), whose frame has
 * no sidebar (`docs/specs/session-pop-out.md`, "Startup frame"). The mark is presentation only: the
 * window's role comes from the preload. The build makes this module one classic script
 * (`startupScriptPlugin`, scripts/vite/startup-script.ts) that index.html loads with a blocking
 * `<script src>` in its head, before the body is parsed. appearance-preferences-runtime.ts owns the
 * cache and restores the rest of the appearance once the renderer runs.
 */
import {
  DEFAULT_APPEARANCE_PREFERENCES,
  INTERFACE_SCALE_MAX,
  INTERFACE_SCALE_MIN,
} from '@shared/types/appearance-preferences'
import { APPEARANCE_PREFERENCES_CACHE_KEY } from '@/shared/lib/appearance-preferences-cache-key'

/** `value[key]`, when `value` is an object that has it. */
function member(value: unknown, key: string) {
  if (typeof value !== 'object' || value === null || !(key in value)) return undefined
  const found: unknown = Reflect.get(value, key)
  return found
}

/** The cached scale, when the cache holds a valid one other than the default. */
function cachedInterfaceScale() {
  const raw = localStorage.getItem(APPEARANCE_PREFERENCES_CACHE_KEY)
  if (raw === null) return undefined
  const cached: unknown = JSON.parse(raw)
  const scale = member(member(cached, 'typography'), 'interfaceScale')
  if (typeof scale !== 'number' || scale < INTERFACE_SCALE_MIN || scale > INTERFACE_SCALE_MAX) {
    return undefined
  }
  return scale === DEFAULT_APPEARANCE_PREFERENCES.typography.interfaceScale ? undefined : scale
}

/** The pop-out's page loads with this query; the stylesheet hides the frame's sidebar for it. */
const POP_OUT_WINDOW = 'pop-out'

if (new URLSearchParams(location.search).get('window') === POP_OUT_WINDOW) {
  document.documentElement.dataset.window = POP_OUT_WINDOW
}

try {
  const scale = cachedInterfaceScale()
  if (scale !== undefined) {
    document.documentElement.style.fontSize = `${scale}%`
  }
} catch {
  // Unavailable storage or a damaged cache: the window opens at the default scale, and the
  // renderer drops a damaged cache when it restores the appearance.
}
