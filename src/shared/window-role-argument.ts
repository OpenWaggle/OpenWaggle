import type { SessionId } from './types/brand'

/**
 * What a renderer window is for. The main window holds the whole app; a Session pop-out holds
 * the chat of one Session for its whole life (`docs/specs/session-pop-out.md`).
 */
export type WindowRole =
  | { readonly kind: 'main' }
  | { readonly kind: 'pop-out'; readonly sessionId: SessionId }

/**
 * A role argument that is there but cannot be read. Such a window closes instead of becoming a
 * main window: the whole app in a small window floating above every other.
 */
export interface UnreadableWindowRole {
  readonly kind: 'unreadable'
  readonly argument: string
}

/**
 * A role as the renderer arguments carry it, which the preload passes on. The Session id stays
 * text there: branding it would load Effect into the preload, which runs before every page and is
 * kept a thin bridge. The renderer brands it (`shared/lib/window-role.ts`).
 */
export type WindowRoleArgument =
  | { readonly kind: 'main' }
  | { readonly kind: 'pop-out'; readonly sessionId: string }
  | UnreadableWindowRole

/**
 * The main process names a window's role in a renderer argument, which the preload reads and
 * exposes as `window.api.getWindowRole()`, the way the home directory reaches it. Unlike the URL,
 * the page cannot change it: it survives a reload, and editing the hash does not move it.
 *
 * The format is fixed: the main window passes no argument, and a Session pop-out passes
 * `--openwaggle-window-role=pop-out:<id>`, its Session id in `encodeURIComponent` form. An
 * argument in any other form reads as unreadable.
 */
const WINDOW_ROLE_RENDERER_SWITCH = '--openwaggle-window-role='
const POP_OUT_ROLE_PREFIX = 'pop-out:'

const MAIN_WINDOW_ROLE: WindowRoleArgument = { kind: 'main' }

/** The renderer argument for `role`; the main window passes none. */
export function windowRoleRendererArguments(
  role: Exclude<WindowRoleArgument, UnreadableWindowRole>,
) {
  if (role.kind === 'main') return []
  return [
    `${WINDOW_ROLE_RENDERER_SWITCH}${POP_OUT_ROLE_PREFIX}${encodeURIComponent(role.sessionId)}`,
  ]
}

function decodedSessionId(encoded: string) {
  try {
    return decodeURIComponent(encoded)
  } catch {
    return ''
  }
}

/** The role main passed in a renderer's `process.argv`; the main window's when it passed none. */
export function windowRoleFromRendererArguments(argv: readonly string[]) {
  const argument = argv.find((entry) => entry.startsWith(WINDOW_ROLE_RENDERER_SWITCH))
  if (argument === undefined) return MAIN_WINDOW_ROLE
  const value = argument.slice(WINDOW_ROLE_RENDERER_SWITCH.length)
  const sessionId = value.startsWith(POP_OUT_ROLE_PREFIX)
    ? decodedSessionId(value.slice(POP_OUT_ROLE_PREFIX.length))
    : ''
  const role: WindowRoleArgument =
    sessionId === '' ? { kind: 'unreadable', argument } : { kind: 'pop-out', sessionId }
  return role
}
