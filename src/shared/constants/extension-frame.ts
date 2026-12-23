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

/** Limits on what a frame's `openWaggle.actions.chooseFolder` passes to the window's dialog. */
export const EXTENSION_FRAME_FOLDER_DIALOG = {
  TITLE_MAX_LENGTH: 200,
  DEFAULT_PATH_MAX_LENGTH: 4096,
  /** The title when the frame gives none, after the extension's name. */
  DEFAULT_TITLE: 'Choose a folder',
  /** "<Extension>: <title>": a manifest name of up to 120 characters, then the frame's title. */
  WINDOW_TITLE_MAX_LENGTH: 400,
} as const
