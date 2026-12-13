import type { ProviderCatalogScope } from '@shared/types/llm'

/** The scope and project of the list the provider store holds, from its last successful load. */
export interface LoadedCatalog {
  readonly scope: ProviderCatalogScope
  readonly projectPath: string | null
}

/** Whether the store holds the list a load for `scope` and `projectPath` asked for. */
export function holdsCatalog(
  loadedCatalog: LoadedCatalog | null,
  scope: ProviderCatalogScope,
  projectPath: string | null | undefined,
) {
  return loadedCatalog?.scope === scope && loadedCatalog.projectPath === projectPath
}

/** Settles when the newest catalog load does, whether it stored a list or failed. */
let newestCatalogLoad: Promise<void> = Promise.resolve()

/** Counts catalog loads started, so a background re-read can tell that a load replaced it. */
let catalogLoadsStarted = 0

/** How many catalog loads have started. */
export function catalogLoadsStartedCount() {
  return catalogLoadsStarted
}

/** Marks a catalog load as the newest one. Call the returned function once it settles. */
export function startCatalogLoad() {
  catalogLoadsStarted += 1
  let settle = () => {}
  newestCatalogLoad = new Promise((resolve) => {
    settle = resolve
  })
  return settle
}

/**
 * Resolves once the newest catalog load has settled, counting loads started while it waits. A
 * load returns early when a newer one (a recovery or resync reload) replaces it, so a check that
 * awaited only its own load would read the catalog the newer load is about to replace.
 */
export async function newestCatalogLoadSettled(): Promise<void> {
  const load = newestCatalogLoad
  await load
  if (load !== newestCatalogLoad) await newestCatalogLoadSettled()
}
