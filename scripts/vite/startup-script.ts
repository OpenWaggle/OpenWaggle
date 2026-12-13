import { readFile } from 'node:fs/promises'
import type { Plugin, UserConfig } from 'vite'
import { buildFrameRuntime } from './frame-runtime-import'

/**
 * A typed renderer module that must run before the first paint, built into one classic script that
 * the page loads by path with a blocking `<script vite-ignore src="./<fileName>">` in its head.
 * A module script would run only after the body is parsed and the startup frame has painted, and
 * Vite bundles every module script of the page into its entry. The build writes the script beside
 * index.html; the dev server builds and serves it at the same path. It is a file under 'self', so
 * the window's Content Security Policy allows no inline script.
 */
export interface StartupScript {
  /** The typed module, an absolute path. */
  readonly entry: string
  /** The script's file name beside index.html, as the page's `src` names it. */
  readonly fileName: string
  /** The page that loads it, which must name it. */
  readonly page: string
}

type ResolveAlias = NonNullable<NonNullable<UserConfig['resolve']>['alias']>

export function startupScriptPlugin(script: StartupScript) {
  let alias: ResolveAlias = []
  const build = async () => (await buildFrameRuntime(script.entry, alias)).code
  return {
    name: 'openwaggle:startup-script',
    configResolved(config) {
      alias = config.resolve.alias
    },
    configureServer(server) {
      server.middlewares.use((request, response, next) => {
        if (request.url?.split('?')[0] !== `/${script.fileName}`) {
          next()
          return
        }
        build().then(
          (code) => {
            response.setHeader('Content-Type', 'text/javascript')
            response.end(code)
          },
          (error: unknown) => {
            next(error)
          },
        )
      })
    },
    async buildStart() {
      const page = await readFile(script.page, 'utf8')
      if (!page.includes(`src="./${script.fileName}"`)) {
        this.error(`${script.page} must load ./${script.fileName} with a blocking <script src>.`)
      }
    },
    async generateBundle() {
      this.emitFile({ type: 'asset', fileName: script.fileName, source: await build() })
    },
  } satisfies Plugin
}
