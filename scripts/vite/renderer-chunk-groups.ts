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
  'node_modules/@tanstack/react-router/dist/esm/utils.js',
  ...[
    'build-identity-runtime',
    'canonical-json',
    'constants/resource-limits',
    'constants/time',
    'domain/running-workers',
    'domain/session-host-unreachable',
    'session-input-limits',
    'types/action-runs',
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
    'utils/logger-methods',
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
    'env',
    'features/chat/lib/agent-stream-utils',
    'features/sessions/lib/chat-folder-copy',
    'features/sessions/lib/session-deletion-copy',
    'features/settings/lib/right-panel-surface-shortcuts',
    'features/terminal/lib/terminal-event-owner-alias',
    'queries/extensions',
    'queries/failed-read-retry',
    'queries/query-client',
    'queries/query-keys',
    'queries/session-saved-notes',
    'shared/hooks/hotkey-input-policy',
    'shared/hooks/useClickOutside',
    'shared/hooks/useEscapeHotkey',
    'shared/hooks/useKeepPanelInsideWindow',
    'shared/hooks/useMenuKeyboard',
    'shared/hooks/useNow',
    'shared/hooks/usePopover',
    'shared/hooks/useTopLayerPopover',
    'shared/hooks/useAppearanceName',
    'shared/hooks/useStaleSessionHost',
    'shared/hooks/useSyntaxTheme',
    'shared/hooks/useUpdateStatus',
    'shared/lib/agent-event-hub',
    'shared/lib/browser-preview-owner-work',
    'shared/lib/cn',
    'shared/lib/diff-counts',
    'shared/lib/display-path',
    'shared/lib/format',
    'shared/lib/ipc',
    'shared/lib/ipc-error-message',
    'shared/lib/lenient-json',
    'shared/lib/logger',
    'shared/lib/openwaggle-worktree-path',
    'shared/lib/panel-fit',
    'shared/lib/right-panel-maximize',
    'shared/lib/right-panel-surfaces',
    'shared/lib/session-control-query-reader',
    'shared/lib/session-detail-reader',
    'shared/lib/session-route-path',
    'shared/lib/session-switch-panel',
    'shared/lib/shortcut-display',
    'shared/lib/syntax/pierre-syntax',
    'shared/lib/syntax-theme-runtime',
    'shared/lib/window-buttons',
    'shared/ui/menu-styles',
    'shell/desktop-native-admission-store',
    'shell/useFullscreen',
    'shell/workspace-browser-close',
  ].map((module) => `src/renderer/src/${module}.ts`),
  // Shared UI primitives that import only React, react-dom, and `first-load-shared` above.
  ...[
    'Button',
    'Checkbox',
    'ContextMenu',
    'DiffCounts',
    'ModalDialog',
    'PlainTextBlock',
    'Popover',
    'RightPanelMaximizeButton',
    'Select',
    'TextInput',
  ].map((component) => `src/renderer/src/shared/ui/${component}.tsx`),
]

/**
 * The packages `first-load-shared` takes whole: the query and router runtimes, Zustand's middleware
 * and ts-match, which the first load shares with most lazy surfaces and which import no app code.
 * Rolldown chunks a module by the set of lazy chunks that import it, so a new lazy page that reads
 * a query or router hook split these into chunks of their own (the Pull requests page added four,
 * #702; deferred sidebar surfaces split the router hooks, #777). The router's query integration
 * comes with the query runtime: it reaches `dehydrateQuery` only on a server, a branch the minifier
 * drops within one chunk, while across chunks the export kept that function (about 430 bytes) in
 * the first load. In a group of their own beside this one they cost a request before chat ready and
 * about 650 bytes of imports and longer names.
 */
const FIRST_LOAD_PACKAGES =
  /node_modules[\\/](?:@openwaggle[\\/]ts-match[\\/]|@tanstack[\\/](?:react-query|query-core|react-router-ssr-query|router-ssr-query-core)[\\/]|zustand[\\/]esm[\\/]middleware)/

/**
 * React's runtime packages (`react`, `react/jsx-runtime`, `react/compiler-runtime`, `react-dom`)
 * plus `lucide-react`'s icon factory sit strictly below every app and library chunk (`useSelector`,
 * `first-load-shared`, `icons`), so grouping them into one base chunk eliminates four extra
 * first-load requests and merges hundreds of per-chunk runtime import statements with zero risk
 * of chunk cycles.
 */
const REACT_RUNTIME_PACKAGES =
  /node_modules[\\/](?:react[\\/]|react-dom[\\/](?:index\.js|cjs[\\/]react-dom\.production\.js)|lucide-react[\\/]dist[\\/]esm[\\/](?:createLucideIcon|Icon|context|build[\\/]|shared[\\/])|zustand[\\/]esm[\\/](?:vanilla|react)\.mjs)/

/**
 * TanStack Router's shared hook & core runtime sits strictly between `react-runtime` and
 * `first-load-shared` (importing only `rolldown-runtime` and `react-runtime`). Without its own
 * group, each router hook shared with lazy surfaces (`useNavigate`, `useMatch`, `useRouterState`,
 * `useSearch`, `useParams`) splits into a separate 200-550 byte chunk.
 */
const ROUTER_RUNTIME_PACKAGES =
  /node_modules[\\/](?:@tanstack[\\/](?:react-router[\\/]dist[\\/]esm[\\/](?:matchContext|routerContext|useMatch|useNavigate|useParams|useRouter|useRouterState|useSearch|utils)\.js|router-core[\\/]dist[\\/]esm[\\/](?:invariant|load-client|new-process-route-tree|not-found|path|qss|redirect|rewrite|root|router|scroll-restoration|searchParams|sieve-cache|stores|utils)\.js|react-store[\\/]dist[\\/]useSelector\.js|history[\\/]dist[\\/]esm[\\/]index\.js)|use-sync-external-store[\\/])/

/**
 * The chunks that must sit in no chunk cycle, whatever reads what: the build fails when one does
 * (chunk-evaluation-order-plugin.ts).
 */
export const ACYCLIC_RENDERER_CHUNKS = ['react-runtime', 'router-runtime', 'first-load-shared']

/** The renderer's manual chunk groups (`output.codeSplitting.groups`). */
export const RENDERER_CHUNK_GROUPS: Rolldown.CodeSplittingGroup[] = [
  {
    name: 'react-runtime',
    test: REACT_RUNTIME_PACKAGES,
    tags: ['$initial'],
    includeDependenciesRecursively: false,
  },
  {
    name: 'router-runtime',
    test: ROUTER_RUNTIME_PACKAGES,
    tags: ['$initial'],
    includeDependenciesRecursively: false,
  },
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
   * Icons that are not in the initial shell (`$initial`) but are loaded by the chat surface and
   * shared with other lazy routes: without a group, each one splits into a 150-420 byte chunk.
   */
  {
    name: 'chat-icons',
    test: /node_modules[\\/]lucide-react[\\/]dist[\\/]esm[\\/]icons[\\/](?:arrow-right|circle-exclamation-point|heart-pulse|link-horizontal|minus|radio|rotate-cw|send|shield-check|square-arrow-up-right-exit|square-pen|upload)\.mjs$/,
    includeDependenciesRecursively: false,
  },
  /**
   * Shared non-initial UI primitives and helpers already loaded by the chat surface and reused
   * across lazy modals and pages.
   */
  {
    name: 'chat-shared-ui',
    test: /(?:src[\\/]shared[\\/]utils[\\/]source-control-presentation\.ts$|src[\\/]renderer[\\/]src[\\/](?:shared[\\/]ui[\\/](?:ModalDialog|Textarea|ToggleSwitch)\.tsx$|shared[\\/]lib[\\/]terminal-shell\.ts$|features[\\/]session-summary[\\/]model[\\/]session-summary-layout\.ts$))/,
    includeDependenciesRecursively: false,
  },
  /**
   * Small non-initial UI primitives, helpers, and icons shared across secondary pages and dialogs
   * (Settings, Onboarding, Hive, Pull Requests) without touching the initial or chat bundles.
   */
  {
    name: 'lazy-shared-ui',
    test: /(?:src[\\/]shared[\\/]utils[\\/]change-request-url\.ts$|src[\\/]renderer[\\/]src[\\/](?:shared[\\/]ui[\\/](?:CopyButton|SegmentedRadioGroup)\.tsx$|queries[\\/](?:linked-change-request-keys|shared-query-subscription)\.ts$|features[\\/]scheduled-tasks[\\/]lib[\\/]schedule-presets\.ts$)|node_modules[\\/]lucide-react[\\/]dist[\\/]esm[\\/]icons[\\/](?:lock|plug-zap|star)\.mjs$)/,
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
   * Non-initial sidebar surfaces (loaded lazily on interaction or when change requests/branches/
   * updates appear) share one chunk in production so direct per-file `lazy(() => import(...))`
   * calls stay fast in Vitest without splitting the production build into ten tiny chunks.
   */
  {
    name: 'sidebar-deferred',
    test: /src[\\/]renderer[\\/]src[\\/]features[\\/]sidebar[\\/](?:components[\\/](?:MoveChatToProjectDialog|RowMenuDialogPortal|SessionDeleteDialog|SessionQueenWorkersDrawer|SessionRowHoverInspector|SessionRowInspectCard|SidebarAutoArchiveMergedRunner|SidebarBranchRows|SidebarDisplayPopover|SidebarParallelWaggleGroup|SidebarProjectActionsMenu|SidebarProjectMergedStrip|SidebarUpdateChip|open-session-hive-panel)\.tsx?$|hooks[\\/](?:sidebar-merged-archive|useAutoArchiveMergedSessions)\.ts$|lib[\\/]sidebar-merged-cleanup\.ts$)/,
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
