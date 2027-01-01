import { parseJsonUnknown, Schema, safeDecodeUnknown } from '@shared/schema'
import * as Effect from 'effect/Effect'
import * as FileSystem from 'effect/FileSystem'
import * as Path from 'effect/Path'
import {
  iconReferenceFiles,
  normalizeRelativePath,
  orderManifestIcons,
} from '../../domain/project-icon/icon-references'
import {
  FRAMEWORK_ICON_FILES,
  HTML_ENTRY_FILES,
  MANIFEST_FILES,
  MONOREPO_PARENT_FOLDERS,
  MONOREPO_SINGLE_FOLDERS,
  PROJECT_ICON_MAX_BYTES,
} from '../../domain/project-icon/project-icon-locations'
import { createLogger } from '../../logger'
import { fileSizeBytes } from '../../platform/platform-file-errors'
import {
  encodeSafeImageDataUrl,
  extractFaviconCandidatesFromHtml,
  type SafeImageLimits,
  validateInlineFaviconDataUrl,
} from '../../services/favicon-image-validator'

const logger = createLogger('project-icon')

/** A project's icon may be larger than a web page's favicon, up to the file size limit. */
export const PROJECT_ICON_LIMITS = {
  maxBytes: PROJECT_ICON_MAX_BYTES,
  maxSvgBytes: PROJECT_ICON_MAX_BYTES,
} as const satisfies SafeImageLimits

/** Children of `apps/` and `packages/` looked at, so a huge workspace cannot make a lookup slow. */
const MAX_MONOREPO_CHILDREN = 40
/**
 * Icons tried from one page or manifest. Real ones declare a handful; a hostile page can declare
 * thousands, each costing file reads (PR #825 review).
 */
const MAX_DECLARED_ICONS_PER_FILE = 16
/**
 * Bytes one lookup reads at most, over every page, manifest and image it tries: 16 files at the
 * size limit. Real projects read a few small files; a hostile one cannot point thousands of
 * references at large files across its monorepo roots (PR #825 review).
 */
const MAX_BYTES_READ_PER_LOOKUP = 16 * PROJECT_ICON_MAX_BYTES
const NO_FOLDERS: readonly string[] = []

const manifestSchema = Schema.Struct({
  icons: Schema.optionalKey(
    Schema.Array(
      Schema.Struct({
        src: Schema.String,
        sizes: Schema.optionalKey(Schema.String),
      }),
    ),
  ),
})

function folderOf(relativeFile: string) {
  const index = relativeFile.lastIndexOf('/')
  return index === -1 ? '' : relativeFile.slice(0, index)
}

function underRoot(rootFolder: string, relativeFile: string) {
  return rootFolder === '' ? relativeFile : `${rootFolder}/${relativeFile}`
}

/** The first non-null answer of `lookup`, trying `items` in order. */
function firstFound<T, R, E>(items: readonly T[], lookup: (item: T) => Effect.Effect<R | null, E>) {
  return Effect.gen(function* () {
    for (const item of items) {
      const found = yield* lookup(item)
      if (found !== null) return found
    }
    return null
  })
}

/**
 * Looks for a project's icon on disk, stopping at the first image: icons the project declares
 * (pages and web manifests), then the usual framework locations, in the project root and then in
 * `apps/*`, `packages/*` and `website/` one level down. A file over the size limit, or whose own
 * bytes are not a safe image, is skipped.
 */
export function findProjectIconFile(projectPath: string) {
  return Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem
    const path = yield* Path.Path

    const absolute = (relative: string) => path.join(projectPath, ...relative.split('/'))

    // Each file is tried once per lookup, and reads stop once the byte budget is spent.
    const tried = new Set<string>()
    let bytesLeft = MAX_BYTES_READ_PER_LOOKUP
    const readBounded = (relative: string) =>
      Effect.gen(function* () {
        if (tried.has(relative) || bytesLeft <= 0) return null
        tried.add(relative)
        const filePath = absolute(relative)
        const info = yield* fs.stat(filePath)
        const size = fileSizeBytes(info)
        if (info.type !== 'File' || size > PROJECT_ICON_MAX_BYTES || size > bytesLeft) return null
        bytesLeft -= size
        return yield* fs.readFile(filePath)
      }).pipe(Effect.orElseSucceed(() => null))

    const readText = (relative: string) =>
      Effect.map(readBounded(relative), (bytes) =>
        bytes === null ? null : new TextDecoder('utf-8').decode(bytes),
      )

    const loadImage = (relative: string) =>
      Effect.map(readBounded(relative), (bytes) =>
        bytes === null ? null : encodeSafeImageDataUrl(bytes, PROJECT_ICON_LIMITS),
      )

    const loadReference = (reference: string, containerFolder: string, rootFolder: string) =>
      firstFound(iconReferenceFiles(reference, containerFolder), (file) =>
        loadImage(underRoot(rootFolder, file)),
      )

    const declaredByPage = (rootFolder: string, page: string) =>
      Effect.gen(function* () {
        const html = yield* readText(underRoot(rootFolder, page))
        if (html === null) return null
        const declared = extractFaviconCandidatesFromHtml(html).slice(
          0,
          MAX_DECLARED_ICONS_PER_FILE,
        )
        return yield* firstFound(declared, (href) =>
          href.trim().toLowerCase().startsWith('data:')
            ? Effect.succeed(validateInlineFaviconDataUrl(href))
            : loadReference(href, folderOf(page), rootFolder),
        )
      })

    const declaredByManifest = (rootFolder: string, manifestFile: string) =>
      Effect.gen(function* () {
        const text = yield* readText(underRoot(rootFolder, manifestFile))
        if (text === null) return null
        const parsed = yield* Effect.try({
          try: () => parseJsonUnknown(text),
          catch: (cause) => cause,
        }).pipe(
          Effect.tapError(() =>
            Effect.sync(() => {
              logger.debug('Skipped a web manifest that is not valid JSON', {
                file: underRoot(rootFolder, manifestFile),
              })
            }),
          ),
          Effect.orElseSucceed(() => null),
        )
        const decoded = safeDecodeUnknown(manifestSchema, parsed)
        if (!decoded.success) return null
        const declared = orderManifestIcons(decoded.data.icons ?? []).slice(
          0,
          MAX_DECLARED_ICONS_PER_FILE,
        )
        return yield* firstFound(declared, (src) =>
          loadReference(src, folderOf(manifestFile), rootFolder),
        )
      })

    const searchRoot = (rootFolder: string) =>
      Effect.gen(function* () {
        const declared =
          (yield* firstFound(HTML_ENTRY_FILES, (page) => declaredByPage(rootFolder, page))) ??
          (yield* firstFound(MANIFEST_FILES, (file) => declaredByManifest(rootFolder, file)))
        if (declared !== null) return declared
        return yield* firstFound(FRAMEWORK_ICON_FILES, (file) =>
          loadImage(underRoot(rootFolder, file)),
        )
      })

    const isFolder = (relative: string) =>
      fs.stat(absolute(relative)).pipe(
        Effect.map((info) => info.type === 'Directory'),
        Effect.orElseSucceed(() => false),
      )

    const childFolders = (parent: string) =>
      Effect.gen(function* () {
        const names = yield* fs.readDirectory(absolute(parent))
        const folders: string[] = []
        for (const name of names.toSorted()) {
          if (folders.length >= MAX_MONOREPO_CHILDREN) break
          const folder = normalizeRelativePath(`${parent}/${name}`)
          if (folder !== null && (yield* isFolder(folder))) folders.push(folder)
        }
        return folders
      }).pipe(Effect.orElseSucceed(() => NO_FOLDERS))

    const monorepoRoots = Effect.gen(function* () {
      const children = yield* Effect.forEach(MONOREPO_PARENT_FOLDERS, childFolders)
      const single = yield* Effect.filter(MONOREPO_SINGLE_FOLDERS, isFolder)
      return [...children.flat(), ...single]
    })

    const rootIcon = yield* searchRoot('')
    if (rootIcon !== null) return rootIcon
    return yield* firstFound(yield* monorepoRoots, searchRoot)
  })
}
