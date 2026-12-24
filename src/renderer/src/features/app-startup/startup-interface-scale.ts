/**
 * Applies the cached interface scale and Appearance before the first paint, so the startup frame in
 * index.html has the shell's geometry and colours, and marks a Session pop-out's page
 * (`?window=pop-out`), whose frame has no sidebar (`docs/specs/session-pop-out.md`, "Startup
 * frame"). The mark is presentation only: the window's role comes from the preload. The build
 * makes this module one classic script (`startupScriptPlugin`, scripts/vite/startup-script.ts) that
 * index.html loads with a blocking `<script src>` in its head, before the body is parsed.
 * appearance-preferences-runtime.ts owns the cache and restores the rest of the appearance once the
 * renderer runs.
 */
import {
  DEFAULT_APPEARANCE_PREFERENCES,
  INTERFACE_SCALE_MAX,
  INTERFACE_SCALE_MIN,
  LEGACY_APPEARANCE_CHOICE,
} from '@shared/types/appearance-preferences'
import { appearanceForChoice, DARK_COLOR_SCHEME_QUERY } from '@/shared/lib/appearance'
import { APPEARANCE_PREFERENCES_CACHE_KEY } from '@/shared/lib/appearance-preferences-cache-key'

/** `value[key]`, when `value` is an object that has it. */
function member(value: unknown, key: string) {
  if (typeof value !== 'object' || value === null || !(key in value)) return undefined
  const found: unknown = Reflect.get(value, key)
  return found
}

/**
 * The cache as a JSON object, or `undefined` when there is none, it cannot be read, or it holds
 * anything but an object. That agrees with the renderer for every cache the app writes; an object
 * the app never writes, which the renderer drops as damaged, still reads here as an older install.
 */
function readCache() {
  try {
    const raw = localStorage.getItem(APPEARANCE_PREFERENCES_CACHE_KEY)
    if (raw === null) return undefined
    const cached: unknown = JSON.parse(raw)
    return typeof cached === 'object' && cached !== null && !Array.isArray(cached)
      ? cached
      : undefined
  } catch {
    // Unavailable storage or a damaged cache: the window opens with the defaults, and the
    // renderer drops a damaged cache when it restores the appearance.
    return undefined
  }
}

/** The cached scale, when the cache holds a valid one other than the default. */
function cachedInterfaceScale(cached: unknown) {
  const scale = member(member(cached, 'typography'), 'interfaceScale')
  if (typeof scale !== 'number' || scale < INTERFACE_SCALE_MIN || scale > INTERFACE_SCALE_MAX) {
    return undefined
  }
  return scale === DEFAULT_APPEARANCE_PREFERENCES.typography.interfaceScale ? undefined : scale
}

/**
 * The Appearance the window opens in (ADR 0105). A window that cached its appearance before the
 * choice existed belongs to an install that stays Dark. With no cache, a new install, System; the
 * main process has already set the color scheme to the choice it saved, if any.
 */
function startupAppearance(cached: unknown) {
  const choice = member(cached, 'appearance')
  if (cached !== undefined && choice === undefined) return LEGACY_APPEARANCE_CHOICE
  // A page with no media queries (jsdom) has no system to follow, as in appearance-choice.ts.
  const systemIsDark =
    typeof matchMedia !== 'function' || matchMedia(DARK_COLOR_SCHEME_QUERY).matches
  return appearanceForChoice(
    choice === 'light' || choice === 'dark' ? choice : 'system',
    systemIsDark,
  )
}

/** The pop-out's page loads with this query; the stylesheet hides the frame's sidebar for it. */
const POP_OUT_WINDOW = 'pop-out'

if (new URLSearchParams(location.search).get('window') === POP_OUT_WINDOW) {
  document.documentElement.dataset.window = POP_OUT_WINDOW
}

const cached = readCache()
const scale = cachedInterfaceScale(cached)
if (scale !== undefined) {
  document.documentElement.style.fontSize = `${scale}%`
}
document.documentElement.dataset.theme = startupAppearance(cached)
