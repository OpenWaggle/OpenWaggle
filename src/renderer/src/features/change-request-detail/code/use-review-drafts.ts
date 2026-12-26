import type {
  ChangeRequestReviewDraftComment,
  ChangeRequestReviewDraftResult,
} from '@shared/types/change-request-review-draft'
import { useState } from 'react'
import {
  useChangeRequestReviewDraft,
  useChangeRequestReviewDraftActions,
} from '@/queries/change-request-review-draft'
import { type CommentLocation, locationFields } from './draft-lines'

/*
 * The review's line comments as drafts the Host keeps (story 41): the composer on a selected range,
 * the edit of a saved comment, and their deletion. The text being written lives here, not in the
 * composer, so a refused save or a redrawn diff never loses it.
 */

/**
 * The comment being written: a new one on a range of the patch read at `pin`, or a saved one
 * being edited (it keeps the head it was written on).
 */
export type CommentEditor =
  | {
      readonly mode: 'new'
      readonly location: CommentLocation
      readonly text: string
      readonly pin: string | null
    }
  | { readonly mode: 'edit'; readonly id: string; readonly text: string; readonly original: string }

export interface EditorState {
  readonly editor: CommentEditor | null
  readonly saving: boolean
  readonly error: string | null
}

const CLOSED: EditorState = { editor: null, saving: false, error: null }

function without<V>(map: ReadonlyMap<string, V>, key: string) {
  const next = new Map(map)
  next.delete(key)
  return next
}

/** A selection moves the composer, keeping its text; an edited comment keeps its edit. */
function selected(state: EditorState, location: CommentLocation | null, pin: string | null) {
  const { editor } = state
  if (location === null) {
    // Clearing the selection closes only an empty composer.
    return editor?.mode === 'new' && editor.text.trim() === '' ? CLOSED : state
  }
  if (editor?.mode === 'edit' && editor.text !== editor.original) return state
  const next: EditorState = {
    editor: { mode: 'new', location, text: editor?.mode === 'new' ? editor.text : '', pin },
    saving: false,
    error: null,
  }
  return next
}

/**
 * A new comment written on lines of the patch before "Load new commits": its line numbers name the
 * old head, so it keeps its text but cannot be saved until a line of the new patch is picked.
 * Empty, it simply closes.
 */
function withPin(state: EditorState, pin: string | null) {
  const { editor } = state
  if (editor?.mode !== 'new' || editor.pin === pin) return { state, moved: null }
  if (editor.text.trim() === '') return { state: CLOSED, moved: null }
  return { state, moved: editor.location }
}

export function useReviewDrafts(url: string, pin: string | null, read: boolean) {
  const draftRead = useChangeRequestReviewDraft(read ? url : null, pin)
  const actions = useChangeRequestReviewDraftActions(url, pin)
  const [held, setState] = useState<EditorState>(CLOSED)
  const { state, moved } = withPin(held, pin)
  const [deleting, setDeleting] = useState<ReadonlyMap<string, string | null>>(() => new Map())
  const comments = draftRead.draft?.comments ?? []

  const saved = (result: ChangeRequestReviewDraftResult) => {
    setState((current) =>
      result.status === 'saved' ? CLOSED : { ...current, saving: false, error: result.message },
    )
  }
  const save = () => {
    const { editor } = state
    const body = editor?.text.trim() ?? ''
    if (editor === null || body === '' || pin === null || state.saving || moved !== null) return
    const comment =
      editor.mode === 'edit' ? comments.find((entry) => entry.id === editor.id) : undefined
    if (editor.mode === 'edit' && comment === undefined) {
      setState({ ...state, error: 'This comment is no longer in the draft.' })
      return
    }
    setState({ ...state, saving: true, error: null })
    if (comment === undefined && editor.mode === 'new') {
      void actions
        .saveComment({ ...locationFields(editor.location), body, headCommit: pin })
        .then(saved)
      return
    }
    if (comment !== undefined) void actions.saveComment({ ...fieldsOf(comment), body }).then(saved)
  }
  const remove = (id: string) => {
    setDeleting((current) => new Map(current).set(id, null))
    void actions.deleteComment(id).then((result) => {
      setDeleting((current) =>
        result.status === 'saved' ? without(current, id) : new Map(current).set(id, result.message),
      )
    })
  }

  return {
    draft: draftRead.draft,
    refusal: draftRead.refusal,
    loaded: draftRead.loaded,
    comments,
    state,
    /** Where the new comment being written sat on the previous commits, or null. */
    moved,
    /** The diff view's selection: opens or moves the composer. */
    select: (location: CommentLocation | null) =>
      setState((current) => selected(withPin(current, pin).state, location, pin)),
    edit: (comment: ChangeRequestReviewDraftComment) =>
      setState({
        editor: { mode: 'edit', id: comment.id, text: comment.body, original: comment.body },
        saving: false,
        error: null,
      }),
    write: (text: string) =>
      setState((current) => {
        const shown = withPin(current, pin).state
        return shown.editor === null ? shown : { ...shown, editor: { ...shown.editor, text } }
      }),
    cancel: () => setState(CLOSED),
    save,
    remove,
    /** Whether a comment's delete runs, and why the last one failed. */
    deletion: (id: string) => ({
      running: deleting.get(id) === null,
      error: deleting.get(id) ?? null,
    }),
    setBody: actions.setBody,
  }
}

function fieldsOf(comment: ChangeRequestReviewDraftComment) {
  return {
    id: comment.id,
    path: comment.path,
    line: comment.line,
    side: comment.side,
    ...(comment.startLine === undefined ? {} : { startLine: comment.startLine }),
    headCommit: comment.headCommit,
  }
}

export type ReviewDrafts = ReturnType<typeof useReviewDrafts>
