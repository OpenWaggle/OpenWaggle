import { OPENWAGGLE_EXTENSION } from './extensions'

export const EXTENSION_FRAME_MESSAGE_CHANNEL = 'openwaggle-extension-frame'

export const OPENWAGGLE_EXTENSION_FRAME_PROTOCOL = {
  SCHEME: 'openwaggle-extension-frame',
  HOST: 'frame',
  FRAME_PATH_PREFIX: '/frames',
  DOCUMENT_PATH: 'index.html',
  STYLE_PATH: 'frame.css',
  BOOTSTRAP_PATH: 'bootstrap.js',
} as const

export const OPENWAGGLE_EXTENSION_FRAME_ROOT_ID = 'openwaggle-extension-root'

export const EXTENSION_FRAME_SURFACE_ACTION = {
  CUSTOM_INTERACTION_RESPONSE: 'custom-interaction-response',
} as const

const FOLDER_DIALOG_TITLE_MAX_LENGTH = 200
/** What the window puts around the frame's title: " (", then "): ". */
const FOLDER_DIALOG_TITLE_SEPARATORS_LENGTH = ' ('.length + '): '.length

/** Limits on what a frame's `openWaggle.actions.chooseFolder` passes to the window's dialog. */
export const EXTENSION_FRAME_FOLDER_DIALOG = {
  TITLE_MAX_LENGTH: FOLDER_DIALOG_TITLE_MAX_LENGTH,
  DEFAULT_PATH_MAX_LENGTH: 4096,
  /** The title when the frame gives none, after the extension's name and ID. */
  DEFAULT_TITLE: 'Choose a folder',
  /**
   * "<Extension> (<id>): <title>" at its longest: a manifest name and a package ID at their limits,
   * the separators, then the frame's title (421 characters).
   */
  WINDOW_TITLE_MAX_LENGTH:
    OPENWAGGLE_EXTENSION.LIMITS.NAME_MAX_LENGTH +
    OPENWAGGLE_EXTENSION.LIMITS.ID_MAX_LENGTH +
    FOLDER_DIALOG_TITLE_SEPARATORS_LENGTH +
    FOLDER_DIALOG_TITLE_MAX_LENGTH,
} as const
