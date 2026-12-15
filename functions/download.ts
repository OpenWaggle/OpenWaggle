/**
 * Cloudflare Pages Function for `https://openwaggle.ai/download` and `/download/`: the website's
 * Download buttons. It redirects to the installer for the visitor's platform in the newest app
 * release; the behavior lives in `functions/_lib/app-download.ts`. The resolver lives as long as
 * the server instance and shares its tag with the location's other instances through
 * Cloudflare's cache (`functions/_lib/app-release-tag.ts`).
 */
import { handleAppDownloadRequest } from './_lib/app-download'
import { createAppReleaseResolver, edgeReleaseTagStore } from './_lib/app-release-tag'
import { runtimeDependencies } from './_lib/dependencies'
import type { StatisticsFunctionContext } from './_lib/handler'

const dependencies = runtimeDependencies()
const resolveAppRelease = createAppReleaseResolver(
  dependencies,
  edgeReleaseTagStore(Reflect.get(globalThis, 'caches')),
)

export function onRequest(context: StatisticsFunctionContext) {
  return handleAppDownloadRequest(context.request, resolveAppRelease, context, dependencies)
}
