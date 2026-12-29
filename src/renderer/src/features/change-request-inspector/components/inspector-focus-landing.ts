import type { ChangeRequestCheck } from '@shared/types/change-request-hosted'
import { createContext, type RefObject, use, useEffect } from 'react'
import { checkGroupOf } from '../model/change-request-check-groups'
import type { InspectorFocusRequest, InspectorFocusTarget } from '../model/inspector-focus'
import { CHECK_LOG_TOGGLE_ATTRIBUTE } from './ChangeRequestCheckRow'

/** What `ConversationThread` marks its toggle with, and an unresolved thread's too. */
const THREAD_TOGGLE_ATTRIBUTE = 'data-thread-toggle'
const UNRESOLVED_THREAD_ATTRIBUTE = 'data-unresolved'

/**
 * A place the inspector was asked to open at (`askInspectorFocus`), for the tab bodies of the
 * request it shows. Only the inspector provides it; the Pull requests page's detail has none.
 */
interface InspectorFocus {
  /** The store's request, the same object until it is spent. */
  readonly request: InspectorFocusRequest
  readonly target: InspectorFocusTarget
  /** The place was reached, or cannot be: the request is spent. */
  readonly settle: () => void
}

export const InspectorFocusContext = createContext<InspectorFocus | null>(null)

/** The failed check of that name, else any check of that name. */
function checkNamed(checks: readonly ChangeRequestCheck[], name: string) {
  const named = checks.filter((check) => check.name === name)
  return named.find((check) => checkGroupOf(check.status) === 'failed') ?? named[0]
}

/**
 * Focus for a place that is not there: the selected tab of the inspector's strip, else the
 * request's title, so focus still lands in the inspector.
 */
function focusInspectorFallback(container: HTMLElement) {
  const panel = container.closest('[role="tabpanel"]')
  const tabId = panel?.getAttribute('aria-labelledby') ?? null
  const tab = tabId === null ? null : document.getElementById(tabId)
  const title = container.closest('section')?.querySelector<HTMLElement>('h3[tabindex="-1"]')
  const next = tab ?? title
  next?.focus()
}

/**
 * The check the inspector was asked to open the log of, once the checks are read: the failed check
 * of that name, or null when it is gone or keeps no log. Null while there is no such request or
 * the checks are not read yet.
 */
export function useCheckLogLanding(input: {
  readonly checks: readonly ChangeRequestCheck[] | null
  /** The host keeps logs OpenWaggle can read. */
  readonly logs: boolean
}) {
  const focus = use(InspectorFocusContext)
  if (focus?.target.kind !== 'check-log' || input.checks === null) return null
  const check = checkNamed(input.checks, focus.target.checkName)
  const opens = check !== undefined && input.logs && check.hasLog !== false && !check.heldForRerun
  return { focus, check: opens ? check : null }
}

/**
 * Once the landing's log is open, moves focus to the check's Log button, which stays in the list
 * while the log opens, and spends the request. Without a log to open, focus goes to the Checks tab.
 */
export function useCheckLogFocus(
  landing: ReturnType<typeof useCheckLogLanding>,
  container: RefObject<HTMLElement | null>,
) {
  useEffect(() => {
    if (landing === null) return
    landing.focus.settle()
    const element = container.current
    if (element === null) return
    const toggle =
      landing.check === null
        ? null
        : element.querySelector<HTMLElement>(
            `[${CHECK_LOG_TOGGLE_ATTRIBUTE}="${CSS.escape(landing.check.id)}"]`,
          )
    if (toggle === null) focusInspectorFallback(element)
    else toggle.focus()
  }, [landing, container])
}

/**
 * Lands on the first unresolved review thread once the conversation is read, which an unresolved
 * thread shows open: focus moves to its toggle and scrolls it into view. With none left, focus
 * goes to the Conversation tab.
 */
export function useUnresolvedThreadLanding(input: {
  readonly read: boolean
  readonly container: RefObject<HTMLElement | null>
}) {
  const focus = use(InspectorFocusContext)
  const { read, container } = input
  useEffect(() => {
    if (focus?.target.kind !== 'unresolved-thread' || !read) return
    focus.settle()
    const element = container.current
    if (element === null) return
    const thread = element.querySelector<HTMLElement>(
      `[${THREAD_TOGGLE_ATTRIBUTE}][${UNRESOLVED_THREAD_ATTRIBUTE}]`,
    )
    if (thread === null) focusInspectorFallback(element)
    else thread.focus()
  }, [focus, read, container])
}
