import type { Rolldown } from 'vite'

/**
 * The renderer's manual chunk groups (`output.codeSplitting.groups`).
 *
 * Every icon the page's first load imports goes in one chunk. Rolldown chunks a module by the set
 * of lazy chunks that also import it, so each icon a lazy surface shared with the first load was a
 * chunk of its own: about forty of the 300-byte requests before a chat is ready. `index.html`
 * loads all of them anyway, so one chunk loads the same bytes. Only the icon modules are grouped:
 * their dependencies (the icon factory, React) stay in their own chunks, and an icon only lazy
 * surfaces use stays with them.
 */
export const RENDERER_CHUNK_GROUPS: Rolldown.CodeSplittingGroup[] = [
  {
    name: 'icons',
    test: /node_modules[\\/]lucide-react[\\/]dist[\\/]esm[\\/]icons[\\/]/,
    tags: ['$initial'],
    includeDependenciesRecursively: false,
  },
  /**
   * The sidebar's startup modules in one chunk, with the page frame and the small modules the
   * sidebar shares with the lazy Sidebar pages and the palette: the page list and icons, and the
   * Usage & Cost query and format behind today's spend (ADR 0093). Each of those shared modules
   * was otherwise a chunk of its own, and the frame sat in the entry file.
   */
  {
    name: 'sidebar',
    test: /src[\\/]renderer[\\/]src[\\/](?:features[\\/]sidebar[\\/]|shared[\\/]lib[\\/]sidebar-page|queries[\\/]usage-cost\.ts|features[\\/]usage-cost[\\/](?:lib[\\/]usage-cost-format|hooks[\\/]use-today-spend)\.ts|routes[\\/]-sidebar-page-route-surface\.tsx|shell[\\/]SidebarPageFrame\.tsx)/,
    tags: ['$initial'],
    includeDependenciesRecursively: false,
  },
]
