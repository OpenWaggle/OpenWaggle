/**
 * What the native PTY probe (native-pty-contract-probe.ts) and the child processes it starts in a
 * terminal agree on: the markers the children print and the files they are. The children are
 * typed modules started by path with their values in argv; `buildNativeLoadProbe`
 * (native-load-probe-bundle.ts) bundles each beside the probe, and the probe finds them beside
 * itself (`ptyProbeChildPath` in native-pty-probe-support.ts).
 */
export const IDENTITY_PREFIX = 'OPENWAGGLE_PTY_IDENTITY:'
export const IDENTITY_SUFFIX = ':OPENWAGGLE_PTY_IDENTITY_END'
export const PROMPT_OUTPUT = 'OPENWAGGLE_PTY_PROMPT_OK'

export const DESCENDANT_SENTINEL_DELAY_MS = 450
export const FINAL_PAYLOAD_BYTES = 256 * 1024
export const FINAL_PREFIX = 'OPENWAGGLE_PTY_FINAL_START:'
export const FINAL_SUFFIX = ':OPENWAGGLE_PTY_FINAL_END'
export const FINAL_CHARACTER = '~'

/** Each child's file name without its extension: `.ts` beside the source, `.mjs` in the bundle. */
export const PTY_PROBE_CHILDREN = {
  /** Starts the descendant, prints its identity, answers one prompt and stays alive. */
  activeClose: 'native-pty-active-close-child',
  /** Writes the sentinel file after a delay, unless the terminal's close killed it first. */
  descendant: 'native-pty-descendant-child',
  /** Writes the large final payload and exits. */
  finalOutput: 'native-pty-final-output-child',
} as const

/** The source files of the children, for the bundler. */
export const PTY_PROBE_CHILD_SOURCES = Object.values(PTY_PROBE_CHILDREN).map(
  (name) => `scripts/${name}.ts`,
)
