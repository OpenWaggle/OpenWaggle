import { SchemaParse } from '@shared/schema'
import {
  mainWindowNavigationRequestSchema,
  sessionPopOutCloseRequestSchema,
  sessionPopOutDraftSyncSchema,
  sessionPopOutOpenRequestSchema,
  sessionPopOutReturnRequestSchema,
  sessionPopOutSessionRequestSchema,
  sessionPopOutTakeReturnedDraftsSchema,
} from '@shared/schemas/session-pop-out'
import type { SessionId } from '@shared/types/brand'
import * as Effect from 'effect/Effect'
import { windowRoleOf } from '../app-windows'
import type { IpcInvocation } from '../ports/desktop-shell/ipc-transport'
import type { SessionPopOutController } from '../session-pop-out'
import { typedHandle } from './typed-ipc'

const decodeOpenRequest = SchemaParse.decodeUnknownEffect(sessionPopOutOpenRequestSchema)
const decodeReturnRequest = SchemaParse.decodeUnknownEffect(sessionPopOutReturnRequestSchema)
const decodeSessionRequest = SchemaParse.decodeUnknownEffect(sessionPopOutSessionRequestSchema)
const decodeCloseRequest = SchemaParse.decodeUnknownEffect(sessionPopOutCloseRequestSchema)
const decodeNavigationRequest = SchemaParse.decodeUnknownEffect(mainWindowNavigationRequestSchema)
const decodeDraftSync = SchemaParse.decodeUnknownEffect(sessionPopOutDraftSyncSchema)
const decodeTakeReturnedDrafts = SchemaParse.decodeUnknownEffect(
  sessionPopOutTakeReturnedDraftsSchema,
)

/** A page asked for something its window's role does not allow. */
export class SessionPopOutCallerError extends Error {
  constructor(channel: string) {
    super(`"${channel}" is not available to this window.`)
    this.name = 'SessionPopOutCallerError'
  }
}

/**
 * Who may call: any app window, the main window, the pop-out, or the pop-out of the Session a
 * request names. The role comes from the registry (`app-windows.ts`), never from what the page
 * sends.
 */
type Caller =
  | { readonly kind: 'app-window' }
  | { readonly kind: 'main' }
  | { readonly kind: 'pop-out' }
  | { readonly kind: 'pop-out-of'; readonly sessionId: SessionId }

function callerAllowed(event: IpcInvocation, caller: Caller) {
  const role = windowRoleOf(event.sender)
  if (role === null) return false
  if (caller.kind === 'app-window') return true
  if (caller.kind === 'main' || caller.kind === 'pop-out') return role.kind === caller.kind
  return role.kind === 'pop-out' && role.sessionId === caller.sessionId
}

function requireCaller(channel: string, event: IpcInvocation, caller: Caller) {
  const check: Effect.Effect<void, SessionPopOutCallerError> = callerAllowed(event, caller)
    ? Effect.void
    : Effect.fail(new SessionPopOutCallerError(channel))
  return check
}

/**
 * Checks a request about one Session comes from a pop-out before it decodes anything, then that it
 * is the pop-out of the Session it names. Every channel here decodes only once its caller passed: a
 * decode is not even built for a window the role refuses.
 */
function fromPopOutOf<Request extends { readonly sessionId: SessionId }>(
  channel: string,
  event: IpcInvocation,
  decode: () => Effect.Effect<Request, unknown>,
) {
  return requireCaller(channel, event, { kind: 'pop-out' }).pipe(
    Effect.andThen(decode),
    Effect.tap((request) =>
      requireCaller(channel, event, { kind: 'pop-out-of', sessionId: request.sessionId }),
    ),
  )
}

/** The channels the pop-out's own page calls about its Session. */
function registerPopOutChannels(controller: SessionPopOutController) {
  typedHandle('session-pop-out:return', (event, request: unknown) =>
    fromPopOutOf('session-pop-out:return', event, () => decodeReturnRequest(request)).pipe(
      Effect.flatMap((decoded) => Effect.promise(() => controller.returnToMainWindow(decoded))),
    ),
  )
  typedHandle('session-pop-out:close', (event, request: unknown) =>
    fromPopOutOf('session-pop-out:close', event, () => decodeCloseRequest(request)).pipe(
      Effect.flatMap((decoded) => Effect.promise(() => controller.close(decoded))),
    ),
  )
  typedHandle('session-pop-out:sync-drafts', (event, request: unknown) =>
    fromPopOutOf('session-pop-out:sync-drafts', event, () => decodeDraftSync(request)).pipe(
      Effect.map((decoded) => controller.syncDrafts(event.sender.id, decoded)),
    ),
  )
  typedHandle('session-pop-out:read-drafts', (event, request: unknown) =>
    fromPopOutOf('session-pop-out:read-drafts', event, () => decodeSessionRequest(request)).pipe(
      Effect.map((decoded) => controller.readDrafts(decoded)),
    ),
  )
  // Only the pop-out sends the main window somewhere; the main window navigates by itself.
  typedHandle('session-pop-out:open-in-main-window', (event, request: unknown) =>
    requireCaller('session-pop-out:open-in-main-window', event, { kind: 'pop-out' }).pipe(
      Effect.andThen(() => decodeNavigationRequest(request)),
      Effect.map((decoded) => controller.openInMainWindow(decoded)),
    ),
  )
}

/** The channels only the main window calls. */
function registerMainWindowChannels(controller: SessionPopOutController) {
  typedHandle('session-pop-out:open', (event, request: unknown) =>
    requireCaller('session-pop-out:open', event, { kind: 'main' }).pipe(
      Effect.andThen(() => decodeOpenRequest(request)),
      Effect.flatMap((decoded) => Effect.promise(() => controller.open(decoded))),
    ),
  )
  typedHandle('session-pop-out:take-back', (event, request: unknown) =>
    requireCaller('session-pop-out:take-back', event, { kind: 'main' }).pipe(
      Effect.andThen(() => decodeSessionRequest(request)),
      Effect.flatMap((decoded) => Effect.promise(() => controller.takeBack(decoded))),
    ),
  )
  typedHandle('app:take-main-window-navigation-request', (event) =>
    requireCaller('app:take-main-window-navigation-request', event, { kind: 'main' }).pipe(
      Effect.map(() => controller.takeMainWindowNavigationRequest()),
    ),
  )
  typedHandle('session-pop-out:take-returned-drafts', (event, request: unknown) =>
    requireCaller('session-pop-out:take-returned-drafts', event, { kind: 'main' }).pipe(
      Effect.andThen(() => decodeTakeReturnedDrafts(request)),
      Effect.map((decoded) => controller.takeReturnedDrafts(event.sender.id, decoded)),
    ),
  )
}

/**
 * The Session pop-out's channels (`docs/specs/session-pop-out.md`): each checks its caller's
 * window role and decodes its arguments, then calls the controller. Loaded with the other IPC
 * handlers after the window opens, so neither it nor the controller is a startup module.
 */
export function registerSessionPopOutHandlers(controller: SessionPopOutController) {
  typedHandle('session-pop-out:get-state', (event) =>
    requireCaller('session-pop-out:get-state', event, { kind: 'app-window' }).pipe(
      Effect.map(() => controller.state()),
    ),
  )
  registerMainWindowChannels(controller)
  registerPopOutChannels(controller)
}
