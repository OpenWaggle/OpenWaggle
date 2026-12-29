import { create } from 'zustand'

/*
 * Where the Change request inspector opens to when something outside it asks (#702, story 12):
 * the sidebar's hover card opens it on the Checks tab with one failed check's log open, or on the
 * Conversation tab at the first unresolved thread. The card asks, then opens the inspector by its
 * usual route; the inspector takes the request once it shows that request for that Session, opens
 * the place when its read lands and moves focus there.
 */

export type InspectorFocusTarget =
  | { readonly kind: 'check-log'; readonly checkName: string }
  | { readonly kind: 'unresolved-thread' }

export interface InspectorFocusRequest {
  readonly sessionId: string
  readonly url: string
  readonly target: InspectorFocusTarget
}

interface InspectorFocusState {
  readonly request: InspectorFocusRequest | null
}

export const useInspectorFocusStore = create<InspectorFocusState>(() => ({ request: null }))

/** Asks the inspector to open at `target` the next time it shows `url` for `sessionId`. */
export function askInspectorFocus(request: InspectorFocusRequest) {
  useInspectorFocusStore.setState({ request })
}

/** The inspector reached the place, or the person moved on: the request is spent. */
export function settleInspectorFocus(request: InspectorFocusRequest) {
  if (useInspectorFocusStore.getState().request === request) {
    useInspectorFocusStore.setState({ request: null })
  }
}

/** The tab a target lives on. */
export function inspectorFocusTab(target: InspectorFocusTarget) {
  return target.kind === 'check-log' ? ('checks' as const) : ('conversation' as const)
}
