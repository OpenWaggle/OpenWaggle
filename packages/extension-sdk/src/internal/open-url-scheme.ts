/**
 * The schemes a manifest's `openUrlSchemes` may declare, so its Memory notes' links open in another
 * app, each after the person allows it once. `https` links open without a declaration. The refused
 * schemes run code, read local files, reach the browser's own pages or start a system tool, and
 * every scheme starting with `openwaggle` is OpenWaggle's own.
 */
export const OPEN_URL_SCHEME = {
  MAX_LENGTH: 32,
  PATTERN: /^[a-z][a-z0-9+.-]*$/,
  WEB: 'https',
  RESERVED_PREFIX: 'openwaggle',
  REFUSED: Object.freeze([
    'http',
    'file',
    'javascript',
    'data',
    'vbscript',
    'about',
    'blob',
    'filesystem',
    'chrome',
    'chrome-extension',
    'chrome-untrusted',
    'devtools',
    'view-source',
    'ms-msdt',
    'search-ms',
  ] as const),
} as const
