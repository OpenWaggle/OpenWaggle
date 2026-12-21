import { defineCollection } from 'astro:content'
import type { Loader } from 'astro/loaders'
import { z } from 'astro/zod'
import { changelogAnchor, parseChangelog, scopeHeadingIds } from './lib/changelog'
import { docsFrontmatterSchema, parseMarkdownFrontmatter } from './lib/docs-frontmatter'
import {
  builtExtensionListFile,
  type BuiltExtensionDirectoryOrigin,
  EXTENSIONS_LIST_FILE_ENV,
  loadExtensionDirectoryForBuild,
} from './lib/extensions-page'
import type { ExtensionDirectory } from '../../src/shared/extensions-directory/contract'

const DOCS_BASE_DIR = 'src/content/docs'
// The repository's root changelog, which each release PR writes. The website lives one level down.
const CHANGELOG_FILE = '../CHANGELOG.md'

interface FsPromisesModule {
  readdir(
    directory: string,
    options: { readonly withFileTypes: true },
  ): Promise<readonly { readonly name: string; isDirectory(): boolean }[]>
  readFile(filePath: string, encoding: 'utf8'): Promise<string>
}

interface PathModule {
  join(...paths: string[]): string
  relative(from: string, to: string): string
}

function toPosixPath(pathValue: string) {
  return pathValue.replaceAll('\\', '/')
}

function entryIdFromPath(pathValue: string) {
  return toPosixPath(pathValue).replace(/\.(md|mdx)$/u, '')
}

async function collectMarkdownEntries(
  fs: FsPromisesModule,
  path: PathModule,
  directory: string,
  parent = '',
): Promise<string[]> {
  const directoryEntries = await fs.readdir(directory, { withFileTypes: true })
  const entryGroups = await Promise.all(
    directoryEntries.map(async (directoryEntry) => {
      const relativePath = parent ? path.join(parent, directoryEntry.name) : directoryEntry.name
      const absolutePath = path.join(directory, directoryEntry.name)

      if (directoryEntry.isDirectory()) {
        return collectMarkdownEntries(fs, path, absolutePath, relativePath)
      }

      if (/\.(md|mdx)$/u.test(directoryEntry.name)) {
        return [relativePath]
      }

      return []
    }),
  )

  return entryGroups.flat()
}

function docsMarkdownLoader() {
  return {
    name: 'openwaggle-docs-markdown-loader',
    load: async (context) => {
      const { config, store } = context
      const fs = process.getBuiltinModule('node:fs/promises')
      const path = process.getBuiltinModule('node:path')
      const url = process.getBuiltinModule('node:url')

      const rootPath = url.fileURLToPath(config.root)
      const docsPath = path.join(rootPath, DOCS_BASE_DIR)
      const entries = await collectMarkdownEntries(fs, path, docsPath)

      store.clear()

      const loadedEntries = await Promise.all(
        entries.sort().map(async (entry) => {
          const filePath = path.join(docsPath, entry)
          const source = await fs.readFile(filePath, 'utf8')
          const parsed = parseMarkdownFrontmatter(source)
          const id = entryIdFromPath(entry)
          const normalizedFilePath = toPosixPath(path.relative(rootPath, filePath))
          const [data, rendered] = await Promise.all([
            context.parseData({
              id,
              data: parsed.data,
              filePath: normalizedFilePath,
            }),
            context.renderMarkdown(parsed.content, {
              fileURL: url.pathToFileURL(filePath),
            }),
          ])

          return {
            id,
            data,
            body: parsed.content,
            filePath: normalizedFilePath,
            digest: context.generateDigest(source),
            rendered,
          }
        }),
      )

      for (const entry of loadedEntries) {
        // MDX entries compile their own imports/components through the MDX
        // integration at render time; pre-rendering them here would emit raw
        // import statements as text. Markdown entries still pre-render.
        const isMdx = (entry.filePath ?? '').endsWith('.mdx')
        store.set(isMdx ? { ...entry, rendered: undefined, deferredRender: true } : entry)
      }
    },
  } satisfies Loader
}

const docs = defineCollection({
  loader: docsMarkdownLoader(),
  schema: docsFrontmatterSchema,
})

/**
 * One entry per released version in the root CHANGELOG.md, rendered through the same Markdown
 * pipeline as the docs. `order` keeps the file's newest-first order, which the store does not.
 */
function changelogLoader() {
  return {
    name: 'openwaggle-changelog-loader',
    load: async (context) => {
      const { config, store } = context
      const fs = process.getBuiltinModule('node:fs/promises')
      const path = process.getBuiltinModule('node:path')
      const url = process.getBuiltinModule('node:url')

      const rootPath = url.fileURLToPath(config.root)
      const filePath = path.join(rootPath, CHANGELOG_FILE)
      const source = await fs.readFile(filePath, 'utf8')
      const fileURL = url.pathToFileURL(filePath)
      const normalizedFilePath = toPosixPath(path.relative(rootPath, filePath))

      const loadedEntries = await Promise.all(
        parseChangelog(source).map(async (entry, order) => {
          const id = changelogAnchor(entry.version)
          const [data, rendered] = await Promise.all([
            context.parseData({
              id,
              data: { version: entry.version, date: entry.date, order },
              filePath: normalizedFilePath,
            }),
            context.renderMarkdown(entry.body, { fileURL }),
          ])
          return {
            id,
            data,
            body: entry.body,
            filePath: normalizedFilePath,
            digest: context.generateDigest(`${entry.version}\n${entry.date ?? ''}\n${entry.body}`),
            rendered: { ...rendered, html: scopeHeadingIds(rendered.html, id) },
          }
        }),
      )

      store.clear()
      for (const entry of loadedEntries) store.set(entry)
    },
  } satisfies Loader
}

const changelog = defineCollection({
  loader: changelogLoader(),
  schema: z.object({
    version: z.string(),
    date: z.string().optional(),
    order: z.number().int().nonnegative(),
  }),
})

/**
 * The extension list the extensions page is built from: the list published at openwaggle.ai, read
 * with a short timeout so the built HTML lists every entry; the committed copy
 * (build/extensions-directory.json, an empty seed) when it cannot be read; or the file
 * OPENWAGGLE_EXTENSIONS_LIST_FILE names for a local preview. One entry, `directory`, holding the
 * checked list and where it came from; an invalid file fails the build. The browser refreshes the
 * list from the same origin on every visit.
 */
function extensionListLoader() {
  return {
    name: 'openwaggle-extension-list-loader',
    load: async (context) => {
      const { config, logger, store, watcher } = context
      const fs = process.getBuiltinModule('node:fs/promises')
      const path = process.getBuiltinModule('node:path')
      const url = process.getBuiltinModule('node:url')

      const repositoryRoot = path.join(url.fileURLToPath(config.root), '..')
      const override = process.env[EXTENSIONS_LIST_FILE_ENV]
      const { directory, origin } = await loadExtensionDirectoryForBuild({
        repositoryRoot,
        override,
        paths: path,
        fs,
        fetch: (input, init) => fetch(input, init),
        log: (line) => logger.warn(line),
      })
      watcher?.add(builtExtensionListFile(repositoryRoot, override, path))
      const data = await context.parseData({ id: 'directory', data: { directory, origin } })
      store.clear()
      store.set({
        id: 'directory',
        data,
        digest: context.generateDigest(JSON.stringify({ directory, origin })),
      })
    },
  } satisfies Loader
}

const extensions = defineCollection({
  loader: extensionListLoader(),
  schema: z.object({
    directory: z.custom<ExtensionDirectory>(),
    origin: z.custom<BuiltExtensionDirectoryOrigin>(
      (value) => value === 'published' || value === 'file',
    ),
  }),
})

export const collections = { docs, changelog, extensions }
