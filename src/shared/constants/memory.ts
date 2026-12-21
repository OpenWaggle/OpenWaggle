import type { AlwaysLoadedLimit, NoteLoadKind } from '../types/memory'

export const NOTE_LOAD_KINDS = ['always', 'on-demand'] as const satisfies readonly NoteLoadKind[]

/** The kinds of secret Memory removes from a note before it reaches a provider (#622 decision 6). */
export const NOTE_SECRET_KINDS = [
  'url-credentials',
  'jwt',
  'slack-token',
  'github-token',
  'api-key',
  'private-key',
  'bearer-token',
  'basic-credentials',
  'access-key',
  'labelled-credential',
  'random-token',
] as const

/**
 * A note's limits: a one-line note fits an always-loaded list, and a longer fact belongs in
 * `details`. The Host enforces them and the Settings editors cap their fields by them.
 */
export const NOTE_TEXT_MAX_LENGTH = 300
export const NOTE_DETAILS_MAX_LENGTH = 4000

/** The longest link a note keeps to open it where its provider holds it (`openUrl`). */
export const NOTE_OPEN_URL_MAX_LENGTH = 4096

/** The name of the tool that saves a Note, the same whichever Memory provider is active. */
export const SAVE_NOTE_TOOL_NAME = 'save_note'

/** The name of the tool that searches saved Notes, the same whichever Memory provider is active. */
export const SEARCH_NOTES_TOOL_NAME = 'search_notes'

/** The note tools; the Run's Memory, not an Agent definition's `tools`, decides which it gets. */
export const NOTE_TOOL_NAMES = [SAVE_NOTE_TOOL_NAME, SEARCH_NOTES_TOOL_NAME] as const

/** The values the Memory page offers for the always-loaded limit, in tokens (#622 decision 16). */
export const ALWAYS_LOADED_LIMITS = [
  400, 800, 1600, 3000,
] as const satisfies readonly AlwaysLoadedLimit[]

export const DEFAULT_ALWAYS_LOADED_LIMIT: AlwaysLoadedLimit = 800

/**
 * The custom type of the plain entry that keeps a Session's opening notes in its Pi file, so later
 * Runs open with the notes as they were when the Session started (#622 decision 3). Pi never sends
 * it to the model, and the Session tree hides it.
 */
export const OPENWAGGLE_MEMORY_OPENING_CUSTOM_TYPE = 'openwaggle-memory-opening'

/**
 * The custom type of the hidden conversation message that tells an open Session its notes changed
 * elsewhere (#622 decision 3). Its `details` are `NotesChangedMessageDetails`.
 */
export const OPENWAGGLE_MEMORY_UPDATE_CUSTOM_TYPE = 'openwaggle-memory-update'

/**
 * The custom type of the plain entry a Run appends when it could not reach Memory, so the
 * conversation shows a warning above its reply (#622 decision 20). Pi never sends it to the model.
 */
export const OPENWAGGLE_MEMORY_UNAVAILABLE_CUSTOM_TYPE = 'openwaggle-memory-unavailable'

/**
 * Where a profile stands with the dialog that offers Memory to existing users (#622 decision 17):
 * `not-needed` for a profile with no Sessions when Memory first shipped (notes on, no dialog) or
 * one whose Memory switches were already saved; `pending` for a profile that had Sessions, until
 * the dialog is answered; `answered` once Turn on, Not now or a dismissal closed it.
 */
export const MEMORY_EXISTING_USER_SETUP_STATES = ['not-needed', 'pending', 'answered'] as const

/** The built-in Memory provider's key (ADR 0097); an extension's is `ext:<extensionId>/<providerId>`. */
export const COMB_MEMORY_PROVIDER_KEY = 'comb'
