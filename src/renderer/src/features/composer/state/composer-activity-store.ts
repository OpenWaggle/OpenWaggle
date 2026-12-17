import { create } from 'zustand'
import { useComposerStore } from './composer-store'

/**
 * Composer work still in flight for one draft that a Follow-up edit must not interleave with:
 * attachments being prepared (they land in the draft that started them) and queued submissions
 * waiting for Host acknowledgement (acknowledgement clears the draft that submitted them).
 *
 * Keyed by draft context, so work in one Session or branch never blocks an edit in another.
 */
export interface ComposerDraftActivity {
  readonly preparingAttachments: number
  readonly pendingSubmissions: number
}

/** One attachment the composer is preparing, shown in the draft it lands in until it settles. */
export interface PreparingComposerAttachment {
  readonly id: string
  /** The draft visible when the preparation started; null for a composer with no scoped draft. */
  readonly contextKey: string | null
  readonly name: string
  /** `Date.now()` when the preparation started, so its chip can say how long it has taken. */
  readonly startedAt: number
  /**
   * Whether its chip shows: only once it has taken `SHOW_PREPARING_AFTER_MS`, so a quick one does
   * not flicker, and never for a long paste, which has a chip of its own. It holds its attachment
   * slot from the start either way.
   */
  readonly shown: boolean
}

interface PreparationListing {
  /** False for a preparation with a chip of its own: it is listed only to hold its slot. */
  readonly chip?: boolean
}

interface ComposerActivityState {
  readonly drafts: Readonly<Record<string, ComposerDraftActivity>>
  readonly preparing: readonly PreparingComposerAttachment[]
}

const IDLE: ComposerDraftActivity = { preparingAttachments: 0, pendingSubmissions: 0 }

export const useComposerActivityStore = create<ComposerActivityState>(() => ({
  drafts: {},
  preparing: [],
}))

function adjust(contextKey: string, kind: keyof ComposerDraftActivity, delta: 1 | -1) {
  useComposerActivityStore.setState((state) => {
    const current = state.drafts[contextKey] ?? IDLE
    const next = { ...current, [kind]: Math.max(0, current[kind] + delta) }
    const drafts = { ...state.drafts }
    if (next.preparingAttachments === 0 && next.pendingSubmissions === 0) delete drafts[contextKey]
    else drafts[contextKey] = next
    return { drafts }
  })
}

function track<Result>(
  kind: keyof ComposerDraftActivity,
  contextKey: string | null,
  work: Promise<Result>,
) {
  if (!contextKey) return work
  adjust(contextKey, kind, 1)
  const settle = () => adjust(contextKey, kind, -1)
  work.then(settle, settle)
  return work
}

/** A preparation that settles sooner than this never shows a chip, so it does not flicker. */
const SHOW_PREPARING_AFTER_MS = 150

/**
 * Lists `names` as preparing in the draft `contextKey` until `work` settles: holding their slots
 * at once, and shown from `SHOW_PREPARING_AFTER_MS` after the start.
 */
function showPreparing(
  contextKey: string | null,
  names: readonly string[],
  work: Promise<unknown>,
  chip: boolean,
) {
  if (names.length === 0) return
  const startedAt = Date.now()
  const entries = names.map((name) => ({
    id: crypto.randomUUID(),
    contextKey,
    name,
    startedAt,
    shown: false,
  }))
  const ids = new Set<string>(entries.map(({ id }) => id))
  useComposerActivityStore.setState((state) => ({ preparing: [...state.preparing, ...entries] }))
  const timer = chip
    ? setTimeout(() => {
        useComposerActivityStore.setState((state) => ({
          preparing: state.preparing.map((entry) =>
            ids.has(entry.id) ? { ...entry, shown: true } : entry,
          ),
        }))
      }, SHOW_PREPARING_AFTER_MS)
    : undefined
  const settle = () => {
    clearTimeout(timer)
    useComposerActivityStore.setState((state) =>
      state.preparing.some(({ id }) => ids.has(id))
        ? { preparing: state.preparing.filter(({ id }) => !ids.has(id)) }
        : state,
    )
  }
  work.then(settle, settle)
}

/**
 * Counts an attachment preparation against the draft visible when it starts, and lists each of
 * `names` there as preparing until it settles, so the composer shows its progress and the
 * attachment limit counts it. A long paste passes `chip: false`: its own chip shows it.
 */
export function trackAttachmentPreparation<Result>(
  work: Promise<Result>,
  names: readonly string[],
  { chip = true }: PreparationListing = {},
) {
  const contextKey = useComposerStore.getState().activeDraftContextKey
  showPreparing(contextKey, names, work, chip)
  return track('preparingAttachments', contextKey, work)
}

/** The attachments being prepared for the draft `contextKey`, shown or not. */
export function preparingAttachmentsIn(
  preparing: readonly PreparingComposerAttachment[],
  contextKey: string | null,
) {
  return preparing.filter((attachment) => attachment.contextKey === contextKey)
}

/** Counts a queued submission against the draft that submitted it. */
export function trackComposerSubmission<Result>(contextKey: string | null, work: Promise<Result>) {
  return track('pendingSubmissions', contextKey, work)
}

export function selectDraftActivity(contextKey: string | null) {
  return (state: ComposerActivityState) =>
    (contextKey ? state.drafts[contextKey] : undefined) ?? IDLE
}

export function draftActivity(contextKey: string | null) {
  return selectDraftActivity(contextKey)(useComposerActivityStore.getState())
}

/** Why work in flight blocks a Follow-up edit of this draft, or null. */
export function draftBusyReason(activity: ComposerDraftActivity) {
  if (activity.preparingAttachments > 0) return 'preparing' as const
  if (activity.pendingSubmissions > 0) return 'submitting' as const
  return null
}

/** Test helper: marks `contextKey` as having work in flight. */
export function setDraftActivityForTests(
  contextKey: string,
  activity: Partial<ComposerDraftActivity>,
) {
  useComposerActivityStore.setState((state) => ({
    drafts: { ...state.drafts, [contextKey]: { ...IDLE, ...activity } },
  }))
}
