import type { Rolldown } from 'vite'

/**
 * The `first-load-shared` group's modules. A member imports packages, other members, or app code
 * whose chunk never imports the group back (today the `ipc` and `right-panel-catalog` chunks), so
 * the group's chunk sits under every chunk that imports it. A member that imports app code a low
 * chunk shares pulls that chunk under the group while the low chunks the other members serve
 * import the group: the chunks import each other, and the one entered first runs after a chunk
 * that reads it. #736 blanked the window that way (.agents/memory/source-control.md, "PR 3 of
 * #702's renderer budgets"). Add a module with what it imports,
 * or leave it out: the build fails when the group's chunk sits in any chunk cycle, harmless or not
 * (`ACYCLIC_RENDERER_CHUNKS`, chunk-evaluation-order-plugin.ts).
 */
const FIRST_LOAD_SHARED_MODULES = [
  'node_modules/effect/dist/Brand.js',
  ...[
    'build-identity-runtime',
    'canonical-json',
    'constants/time',
    'domain/running-workers',
    'domain/session-host-unreachable',
    'session-input-limits',
    'types/brand',
    'types/project-actions',
    'types/right-panel-surface-id',
    'types/session-query',
    'types/shortcut-catalog',
    'types/shortcut-contract',
    'types/shortcut-defaults',
    'types/shortcut-rule-helpers',
    'utils/automatic-worktree-removal',
    'utils/code-point-length',
    'utils/object-shape',
    'utils/project-action-shortcut-when',
    'utils/project-action-shortcuts',
    'utils/regex-named-groups',
    'utils/session-link',
    'utils/shortcut-rules',
    'utils/validation',
    'utils/worktree',
  ].map((module) => `src/shared/${module}.ts`),
  ...[
    'features/settings/lib/right-panel-surface-shortcuts',
    'features/terminal/lib/terminal-event-owner-alias',
    'queries/query-keys',
    'shared/hooks/hotkey-input-policy',
    'shared/hooks/useClickOutside',
    'shared/hooks/useEscapeHotkey',
    'shared/hooks/useKeepPanelInsideWindow',
    'shared/hooks/useMenuKeyboard',
    'shared/hooks/useNow',
    'shared/hooks/usePopover',
    'shared/hooks/useTopLayerPopover',
    'shared/hooks/useUpdateStatus',
    'shared/lib/browser-preview-owner-work',
    'shared/lib/cn',
    'shared/lib/ipc-error-message',
    'shared/lib/panel-fit',
    'shared/lib/right-panel-surfaces',
    'shared/lib/shortcut-display',
    'shared/lib/window-buttons',
    'shell/desktop-native-admission-store',
    'shell/useFullscreen',
    'shell/workspace-browser-close',
  ].map((module) => `src/renderer/src/${module}.ts`),
  // The menus' Popover and HoverCard, with the hooks above, which import only React and each other.
  'src/renderer/src/shared/ui/HoverCard.tsx',
  'src/renderer/src/shared/ui/Popover.tsx',
]

/**
 * The packages `first-load-shared` takes whole: the query runtime, Zustand's middleware and
 * ts-match, which the first load shares with most lazy surfaces and which import no app code.
 * Rolldown chunks a module by the set of lazy chunks that import it, so a new lazy page that reads
 * a query split these into chunks of their own (the Pull requests page added four, #702). The
 * router's query integration comes with the query runtime: it reaches `dehydrateQuery` only on a
 * server, a branch the minifier drops within one chunk, while across chunks the export kept that
 * function (about 430 bytes) in the first load. In a group of their own beside this one they cost
 * a request before chat ready and about 650 bytes of imports and longer names.
 */
const FIRST_LOAD_PACKAGES =
  /node_modules[\\/](?:@openwaggle[\\/]ts-match[\\/]|@tanstack[\\/](?:react-query|query-core|react-router-ssr-query|router-ssr-query-core)[\\/]|zustand[\\/]esm[\\/]middleware)/

/**
 * The chunks that must sit in no chunk cycle, whatever reads what: the build fails when one does
 * (chunk-evaluation-order-plugin.ts).
 */
export const ACYCLIC_RENDERER_CHUNKS = ['first-load-shared']

/** The renderer's manual chunk groups (`output.codeSplitting.groups`). */
export const RENDERER_CHUNK_GROUPS: Rolldown.CodeSplittingGroup[] = [
  /**
   * Every icon the page's first load imports goes in one chunk. Rolldown chunks a module by the
   * set of lazy chunks that also import it, so each icon a lazy surface shared with the first load
   * was a chunk of its own: about forty of the 300-byte requests before a chat is ready.
   * `index.html` loads all of them anyway, so one chunk loads the same bytes. Only the icon modules
   * are grouped: their dependencies (the icon factory, React) stay in their own chunks, and an icon
   * only lazy surfaces use stays with them.
   */
  {
    name: 'icons',
    test: /node_modules[\\/]lucide-react[\\/]dist[\\/]esm[\\/]icons[\\/]/,
    tags: ['$initial'],
    includeDependenciesRecursively: false,
  },
  /**
   * The sidebar's startup modules in one chunk, with the page frame and the small modules the
   * sidebar shares with the lazy Sidebar pages and the palette: the page list and icons, and the
   * Usage & Cost query and format behind today's spend (ADR 0093), and the Pull requests figure's
   * loader, the page header's slot and the pages' link parameters. Each of those shared modules
   * was otherwise a chunk of its own, and the frame sat in the entry file. The Pull requests
   * modules import only React and, on use, the figure's own chunk, so they bring no chunk under
   * the group.
   */
  {
    name: 'sidebar',
    test: /src[\\/]renderer[\\/]src[\\/](?:features[\\/]sidebar[\\/]|features[\\/]session-summary[\\/]lib[\\/]load-session-summary-components\.ts|shared[\\/]lib[\\/]sidebar-page|queries[\\/]usage-cost\.ts|features[\\/]usage-cost[\\/](?:lib[\\/]usage-cost-format|hooks[\\/]use-today-spend)\.ts|features[\\/]pull-requests[\\/](?:index\.ts|pull-requests-loaders\.tsx)|routes[\\/]-sidebar-page-route-(?:surface\.tsx|search\.ts)|shell[\\/]SidebarPageFrame\.tsx|shared[\\/]ui[\\/]SidebarPageHeaderSlot\.tsx)/,
    tags: ['$initial'],
    includeDependenciesRecursively: false,
  },
  /**
   * Small modules the first load shares with lazy chunks, each of which was a chunk of its own
   * (named by the set of lazy chunks that import it): about 500 bytes of import and export glue
   * and a request before a chat is ready, for a module of 50 to 1,200 bytes. `index.html` loads
   * them all anyway. Only first-load modules are caught (`$initial`), and only by name: a module
   * a lazy surface alone uses stays with it. The packages of `FIRST_LOAD_PACKAGES` join them
   * whole.
   */
  {
    name: 'first-load-shared',
    test: (id) =>
      FIRST_LOAD_PACKAGES.test(id) ||
      FIRST_LOAD_SHARED_MODULES.some((module) => id.replaceAll('\\', '/').endsWith(module)),
    tags: ['$initial'],
    includeDependenciesRecursively: false,
  },
]
