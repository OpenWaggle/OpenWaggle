import { isObjectValue } from '@shared/utils/object-shape'
import { readFileText } from '../adapters/platform-file-access'
import { sha256 } from '../adapters/platform/hashing'
import { loadCommonJsFile, resolvePackage } from '../adapters/platform/package-resolution'

/**
 * Lucide's minified UMD build: the one Lucide file the app ships. Inline visualizations load it as
 * their `lucide` global, the visualize skill copies it, and extension panel icons read its catalog.
 * It is read from `node_modules` on first use: inlined with `?raw`, its 540 KB were part of the
 * main bundle that every process reads at startup.
 */
const LUCIDE_UMD = 'lucide/dist/umd/lucide.min.js'

type LucideAttributes = Readonly<Record<string, string | number | undefined>>
export type LucideIconNode = readonly (readonly [tag: string, attributes: LucideAttributes])[]
export type LucideIconCatalog = Readonly<Record<string, LucideIconNode | undefined>>

/** Memoizes a load on first use. A rejected load is forgotten, so the next caller retries it. */
export function createRetryingLoader<T>(load: () => Promise<T>) {
  let pending: Promise<T> | null = null
  return () => {
    pending ??= load().catch((error: unknown) => {
      pending = null
      throw error
    })
    return pending
  }
}

const DIGEST_LENGTH = 16
/** A Lucide icon node element: `[tag, attributes]`. */
const ICON_ELEMENT_LENGTH = 2

/** The UMD runtime's source, for the inline visualization frame and the visualize skill. */
export const readLucideRuntime = createRetryingLoader(() =>
  readFileText(resolvePackage(LUCIDE_UMD, __filename)),
)

/** The runtime with a digest of it, for a URL the frame may cache for good. */
export const loadLucideRuntimeAsset = createRetryingLoader(async () => {
  const source = await readLucideRuntime()
  return {
    source,
    digest: sha256(source, 'hex').slice(0, DIGEST_LENGTH),
  }
})

function isLucideAttributes(value: unknown): value is LucideAttributes {
  return (
    isObjectValue(value) &&
    Object.values(value).every(
      (attribute: unknown) =>
        attribute === undefined || typeof attribute === 'string' || typeof attribute === 'number',
    )
  )
}

function isLucideIconNode(value: unknown): value is LucideIconNode {
  return (
    Array.isArray(value) &&
    value.every(
      (element: unknown) =>
        Array.isArray(element) &&
        element.length === ICON_ELEMENT_LENGTH &&
        typeof element[0] === 'string' &&
        isLucideAttributes(element[1]),
    )
  )
}

/** The `icons` catalog of a loaded Lucide module, or an error naming what was wrong with it. */
export function lucideIconCatalog(module: unknown) {
  const icons: unknown = isObjectValue(module) ? Reflect.get(module, 'icons') : undefined
  if (!isObjectValue(icons)) throw new Error(`${LUCIDE_UMD} has no icons catalog.`)
  const catalog: Record<string, LucideIconNode> & LucideIconCatalog = {}
  for (const [name, node] of Object.entries(icons)) {
    if (!isLucideIconNode(node)) throw new Error(`${LUCIDE_UMD} has a malformed ${name} icon.`)
    catalog[name] = node
  }
  return catalog
}

/** Lucide's icon catalog, keyed by PascalCase name, loaded once on first use. */
export const loadLucideIcons = createRetryingLoader(async () =>
  lucideIconCatalog(loadCommonJsFile(resolvePackage(LUCIDE_UMD, __filename), __filename)),
)
