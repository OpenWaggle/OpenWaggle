/**
 * Where a project keeps the image that stands for it, in the order the desktop looks (the
 * "Project icon" entry of CONTEXT.md). Every path is relative to a project root and uses `/`.
 * The same places are tried again one level down in a monorepo.
 */

/** Files larger than this are never read as an icon. */
export const PROJECT_ICON_MAX_BYTES = 512 * 1024

/** Pages that may declare `<link rel="icon">`, `shortcut icon` or `apple-touch-icon`. */
export const HTML_ENTRY_FILES = ['index.html', 'public/index.html', 'src/index.html'] as const

/** Web manifests whose `icons` name image files. */
export const MANIFEST_FILES = [
  'manifest.json',
  'site.webmanifest',
  'manifest.webmanifest',
  'public/manifest.json',
  'public/site.webmanifest',
  'public/manifest.webmanifest',
] as const

const FAVICON_FOLDERS = ['', 'public/', 'static/', 'app/', 'src/app/', 'assets/'] as const
const FAVICON_EXTENSIONS = ['svg', 'png', 'ico'] as const
const NEXT_ICON_FOLDERS = ['app/', 'src/app/'] as const
const NEXT_ICON_NAMES = ['icon', 'apple-icon'] as const
const NEXT_ICON_EXTENSIONS = ['svg', 'png', 'ico', 'jpg'] as const
const GITHUB_LOGO_NAMES = ['logo', 'icon'] as const
const GITHUB_LOGO_EXTENSIONS = ['svg', 'png'] as const

/** The usual framework and tool locations: favicons, Next.js, Electron and `.github/` logos. */
export const FRAMEWORK_ICON_FILES: readonly string[] = [
  ...FAVICON_FOLDERS.flatMap((folder) =>
    FAVICON_EXTENSIONS.map((extension) => `${folder}favicon.${extension}`),
  ),
  ...NEXT_ICON_FOLDERS.flatMap((folder) =>
    NEXT_ICON_NAMES.flatMap((name) =>
      NEXT_ICON_EXTENSIONS.map((extension) => `${folder}${name}.${extension}`),
    ),
  ),
  'build/icon.png',
  'resources/icon.png',
  ...GITHUB_LOGO_NAMES.flatMap((name) =>
    GITHUB_LOGO_EXTENSIONS.map((extension) => `.github/${name}.${extension}`),
  ),
]

/** Folders whose children are tried as project roots of their own, then the single folders. */
export const MONOREPO_PARENT_FOLDERS = ['apps', 'packages'] as const
export const MONOREPO_SINGLE_FOLDERS = ['website'] as const
