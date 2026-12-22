/**
 * The arguments of `save_note`, decoded: a save with its note's text, details, load kind, `until`
 * and the notes it `replaces`, or a removal of the notes it names without text.
 */
import { safeDecodeUnknown, Schema } from '@shared/schema'
import { NOTE_LOAD_KINDS } from '@shared/constants/memory'
import { normalizeNoteDetails, normalizeNoteText } from '../../domain/memory/note'
import { normalizeReplacedNoteIds, parseNoteUntil } from '../../domain/memory/note-arguments'

const saveNoteArgumentsSchema = Schema.Struct({
  text: Schema.optionalKey(Schema.String),
  details: Schema.optionalKey(Schema.String),
  load: Schema.optionalKey(Schema.Literals(NOTE_LOAD_KINDS)),
  until: Schema.optionalKey(Schema.String),
  replaces: Schema.optionalKey(Schema.Array(Schema.String)),
  provider: Schema.optionalKey(Schema.String),
})

type SaveNoteArguments = typeof saveNoteArgumentsSchema.Type

/** A save without text removes the notes it replaces; a save with text adds one note. */
function decodeRemoval(data: SaveNoteArguments) {
  const replaces = normalizeReplacedNoteIds(data.replaces ?? [])
  if (!replaces.ok) return { ok: false, reason: replaces.reason } as const
  if (replaces.value.length === 0) {
    return { ok: false, reason: 'The note text is empty.' } as const
  }
  return { ok: true, kind: 'remove', replaces: replaces.value } as const
}

function decodeSave(data: SaveNoteArguments & { readonly text: string }, now: number) {
  const text = normalizeNoteText(data.text)
  if (!text.ok) return { ok: false, reason: text.reason } as const
  const details = normalizeNoteDetails(data.details)
  if (!details.ok) return { ok: false, reason: details.reason } as const
  const until = data.until === undefined ? undefined : parseNoteUntil(data.until, now)
  if (until?.ok === false) return { ok: false, reason: until.reason } as const
  const replaces = normalizeReplacedNoteIds(data.replaces ?? [])
  if (!replaces.ok) return { ok: false, reason: replaces.reason } as const
  return {
    ok: true,
    kind: 'save',
    ...(data.provider === undefined ? {} : { provider: data.provider }),
    text: text.text,
    ...(details.text === undefined ? {} : { details: details.text }),
    load: data.load ?? 'always',
    ...(until === undefined ? {} : { expiresAt: until.value }),
    replaces: replaces.value,
  } as const
}

export function decodeSaveNoteArguments(args: unknown, now: number) {
  const decoded = safeDecodeUnknown(saveNoteArgumentsSchema, args)
  if (!decoded.success) {
    return { ok: false, reason: `Invalid arguments: ${decoded.issues.join('; ')}.` } as const
  }
  const { text } = decoded.data
  return !text?.trim() ? decodeRemoval(decoded.data) : decodeSave({ ...decoded.data, text }, now)
}
