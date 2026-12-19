import { sha256 } from '../platform/hashing'

/**
 * What `openwaggle browser setup` puts on a Linux host (ADR 0092), modelled on t3code's
 * `t3 browser setup` (MIT, pingdotgg/t3code apps/server/src/preview/PreviewBrowserHost.ts).
 */

/** Playwright's folder for each Chrome Headless Shell build it installs. */
const BROWSER_FOLDER_PREFIX = 'chromium_headless_shell-'

/** Set on Ubuntu 23.10 and later: an unprivileged user namespace needs an AppArmor profile. */
export const USERNS_RESTRICTION_PATH = '/proc/sys/kernel/apparmor_restrict_unprivileged_userns'
const APPARMOR_PROFILE_PREFIX = 'openwaggle-chrome-headless-shell'
/** Hex digits of the browser folder's hash in a profile's name. */
const FOLDER_TAG_LENGTH = 8

/**
 * A profile covers one browser folder of one user, so its name carries both: the user's ID and a
 * short hash of the folder. A second user's setup, or the same user's for a second app data folder
 * (a development build, or `OPENWAGGLE_USER_DATA_DIR`), writes and loads its own profile instead of
 * finding another folder's file and reporting the host ready.
 */
export function hostBrowserAppArmorProfileName(userId: number, browsersPath: string) {
  const folderTag = sha256(browsersPath, 'hex').slice(0, FOLDER_TAG_LENGTH)
  return `${APPARMOR_PROFILE_PREFIX}-${String(userId)}-${folderTag}`
}

export function hostBrowserAppArmorProfilePath(userId: number, browsersPath: string) {
  return `/etc/apparmor.d/${hostBrowserAppArmorProfileName(userId, browsersPath)}`
}

/** AppArmor reads these as globbing or quoting in a path; a backslash makes each literal. */
const APPARMOR_SPECIAL_CHARACTERS = /[\\"*?[\]{}^]/gu

/** `path` as part of an AppArmor path that matches only itself. */
function appArmorLiteral(path: string) {
  return path.replace(APPARMOR_SPECIAL_CHARACTERS, (character) => `\\${character}`)
}

/**
 * Ubuntu's own Chrome profile: `unconfined` adds nothing but `userns`, which Chrome's sandbox
 * needs, for the Chrome Headless Shell builds in this Host's browser folder and no other path, so
 * no other program and no other user's files get user namespaces through it.
 */
export function hostBrowserAppArmorProfile(browsersPath: string, userId: number) {
  const builds = appArmorLiteral(`${browsersPath}/${BROWSER_FOLDER_PREFIX}`)
  const name = hostBrowserAppArmorProfileName(userId, browsersPath)
  return `# Written by \`openwaggle browser setup\`: lets the Session Host's headless browser use Chrome's sandbox.
abi <abi/4.0>,
include <tunables/global>

profile ${name} "${builds}*/chrome-headless-shell-*/chrome-headless-shell" flags=(unconfined) {
  userns,

  include if exists <local/${name}>
}
`
}

/**
 * The libraries Chrome Headless Shell loads. Ubuntu 24.04 and Debian 13 renamed some to a `t64`
 * name; setup installs the first name apt offers.
 */
export const HOST_BROWSER_DEBIAN_PACKAGES: readonly (readonly [string, ...string[]])[] = [
  ['libnss3'],
  ['libglib2.0-0t64', 'libglib2.0-0'],
  ['libatk1.0-0t64', 'libatk1.0-0'],
  ['libatk-bridge2.0-0t64', 'libatk-bridge2.0-0'],
  ['libatspi2.0-0t64', 'libatspi2.0-0'],
  ['libcups2t64', 'libcups2'],
  ['libdbus-1-3'],
  ['libdrm2'],
  ['libx11-6'],
  ['libxcb1'],
  ['libxcomposite1'],
  ['libxdamage1'],
  ['libxext6'],
  ['libxfixes3'],
  ['libxrandr2'],
  ['libxkbcommon0'],
  ['libgbm1'],
  ['libpango-1.0-0'],
  ['libcairo2'],
  ['libasound2t64', 'libasound2'],
  ['libexpat1'],
]

/** Without a font a page renders no text; without fontconfig there is no `fc-match` at all. */
export const HOST_BROWSER_FONT_PACKAGES = ['fontconfig', 'fonts-liberation'] as const

const MISSING_LIBRARY = /^\s*(\S+) => not found$/gmu
const LOADER_ERROR = /error while loading shared libraries: ([^:\s]+)/u
const APT_CANDIDATE = /Candidate:\s*(\S+)/u

/** The libraries `ldd` lists as not found, or the one the loader named. */
export function missingLibrariesFrom(versionOutput: string, lddOutput: string) {
  const loaderError = LOADER_ERROR.exec(versionOutput)?.[1]
  if (loaderError === undefined) return []
  const listed = [...lddOutput.matchAll(MISSING_LIBRARY)].flatMap((match) =>
    match[1] === undefined ? [] : [match[1]],
  )
  return listed.length > 0 ? listed : [loaderError]
}

/** Whether `apt-cache policy <name>` offers a version to install. */
export function aptOffersPackage(policyOutput: string) {
  const candidate = APT_CANDIDATE.exec(policyOutput)?.[1]
  return candidate !== undefined && candidate !== '(none)'
}
